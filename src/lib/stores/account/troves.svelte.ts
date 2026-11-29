import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	troveBranch,
	type Trove,
	type TrovesByAccountResponse
} from '#lib/internals/graphql/index.js';
import { Web3Query, Web3Sequence } from '#lib/query/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import type { Address, BranchId, Loan } from '#lib/types/index.js';
import { findOwnerTroves, type OwnerTrove } from '#lib/internals/troves/chainIndex.js';
import { isLiveTroveStatus } from '#lib/internals/protocol/rules.js';
import { findTroveById, type TroveLookup } from '#lib/internals/troves/lookup.js';
import {
	chainRead,
	chainRows,
	chainTargets,
	chainTrove,
	formatLive,
	knownBranchTroves,
	liveKey,
	liveState,
	readLive,
	troveIdHex,
	type ChainRead,
	type LiveRead,
	type LiveState
} from '#lib/internals/troves/live.js';
import { findUnindexed, type Unindexed } from '#lib/internals/troves/unindexed.js';
import { registerAccountStore } from './accountStores.js';

// Svelte 5 runes-based troves store
class TrovesStore {
	// The borrower's troves as the subgraph lists them, or as the chain does
	// when the subgraph fails (troves/chainIndex.ts), which can miss some:
	// `unlisted` says how many, and addTrove takes one by id. A chain listing
	// carries the live reads its rows were built from. The three reads below
	// are the borrower's: a change of borrower (#clearBorrower) drops what they
	// hold and what is in progress, so one that lands late is never shown as
	// the current borrower's.
	#listing = new Web3Query<
		{
			source: 'subgraph' | 'chain';
			rows: Trove[];
			unlisted: number;
			live?: {
				targets: { branchId: BranchId; troveId: string }[];
				results: PromiseSettledResult<LiveRead>[];
			};
		},
		Address
	>({
		key: ['troveListing'],
		read: async (_previous, borrower) => {
			try {
				const response = await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, {
					borrower: borrower.toLowerCase()
				});
				return {
					source: 'subgraph',
					rows: knownBranchTroves(response.troves),
					unlisted: 0
				};
			} catch (e) {
				// The subgraph is only the index; the chain can list most troves
				// on its own
				try {
					const chain = await this.#listFromChain(borrower);
					console.error('Failed to fetch troves:', e);
					return chain;
				} catch (chainError) {
					console.error('Failed to list troves from the chain:', chainError);
					throw e;
				}
			}
		},
		label: 'fetch troves'
	});

	// Loans the subgraph answered without, found on the chain (troves/
	// unindexed.ts): ones it hasn't indexed yet. The last check stays while
	// the next runs, and when it fails, so a refresh doesn't drop them.
	#unindexed = new Web3Query<Unindexed, { borrower: Address; indexed: Trove[] }>({
		key: ['troveUnindexed'],
		read: (_previous, { borrower, indexed }) => findUnindexed(borrower, indexed, this.#manual),
		label: 'check the chain for loans the subgraph lacks'
	});

	// What the chain says about each trove listed when it is read, keyed
	// `${collIndex}:${troveId}` (troves/live.ts); the subgraph stays the index
	// of which troves exist. A trove whose read failed keeps its earlier read
	// and is in `failed`, so the position's `figures` say 'failed' rather than
	// 'live' until a read lands again. Read again after a transaction that
	// changes the loans, once it was asked for: by refresh, or a page keeping
	// it fresh.
	#live = new Web3Query<LiveState>({
		key: ['troveLive'],
		invalidatedBy: 'loans',
		read: async (previous) => {
			const targets = this.#liveTargets();
			const results = targets.length === 0 ? [] : await readLive(targets);
			const { failures, ...state } = liveState(results, targets);
			// A trove whose read failed keeps what it had. Its last live figures
			// are closer to the chain than the subgraph's, and `failed` makes the
			// position say they are old: dropping them would send it back to the
			// indexed ones, which can be a whole redemption or repayment behind.
			const reads = { ...state.reads };
			for (const key of Object.keys(state.failed)) {
				const earlier = previous?.reads[key];
				if (earlier) reads[key] = earlier;
			}
			// Not an error state: the position stays on screen, marked
			// `figures: 'failed'`, and what acts on its figures waits for a read
			// to land.
			if (failures > 0) console.error(`Failed to refresh live data for ${failures} trove(s)`);
			return { reads, failed: state.failed };
		},
		label: 'refresh live data'
	});

	// Troves added by id for the current borrower, with the read that found
	// them: kept across refetches, and handed to the reads that look for them
	#added = $state.raw<{ key: string; row: Trove; read: ChainRead }[]>([]);
	#manual: OwnerTrove[] = [];

	// A refresh is a sequence of reads, which each Web3Query shows the latest
	// of: one overtaken asks nothing more, or it would give the next its borrower
	#fetches = new Web3Sequence();

	// The borrower the loaded troves belong to, lowercased
	#borrower: string | null = null;

	// Loading covers the check for loans the subgraph lacks, so an empty list
	// isn't taken for "no loans" meanwhile
	loading = $derived(this.#fetches.running);
	error = $derived(this.#listing.error);
	lastUpdated = $derived(this.#listing.updatedAt);

	// Where the list came from
	source = $derived(this.#listing.current?.source ?? 'subgraph');

	// The loans the subgraph lists, or the chain does, with the ones the chain
	// supplied that the subgraph lacked
	#listed = $derived.by<Trove[]>(() => {
		const listing = this.#listing.current;
		if (!listing) return [];
		const found = this.source === 'chain' ? [] : (this.#unindexed.current?.rows ?? []);
		const keys = new Set(listing.rows.map((t) => liveKey(t.collateral.collIndex, t.troveId)));
		return [
			...listing.rows,
			...found.filter((t) => !keys.has(liveKey(t.collateral.collIndex, t.troveId)))
		];
	});

	// How many of the loans the chain supplied that the subgraph lacked: they are in `troves`
	unindexedCount = $derived(
		this.source === 'chain' ? 0 : (this.#unindexed.current?.rows.length ?? 0)
	);

	rawTroves = $derived.by<Trove[]>(() => {
		const keys = new Set(this.#listed.map((t) => liveKey(t.collateral.collIndex, t.troveId)));
		return [...this.#listed, ...this.#added.filter((a) => !keys.has(a.key)).map((a) => a.row)];
	});

	// TroveNFTs that neither the scans nor the subgraph listed, less those
	// added by id
	unlistedCount = $derived(
		Math.max(
			0,
			(this.source === 'chain'
				? (this.#listing.current?.unlisted ?? 0)
				: (this.#unindexed.current?.missing ?? 0)) -
				(this.rawTroves.length - this.#listed.length)
		)
	);

	// The chain's reads of each trove: a chain listing's own, which its rows
	// were built from, and the live read's over them. A chain listing that
	// lands forgets the live read before it (refresh), so a live read held
	// is always the newer, and a trove it failed keeps the listing's
	#chainReads = $derived.by((): LiveState | null => {
		const live = this.#live.current;
		const fromListing = this.#listing.current?.live;
		if (!fromListing) return live;
		const { reads, failed } = liveState(fromListing.results, fromListing.targets);
		return live ? { reads: { ...reads, ...live.reads }, failed: live.failed } : { reads, failed };
	});

	reads = $derived<Record<string, ChainRead>>({
		...Object.fromEntries(this.#added.map(({ key, read }) => [key, read])),
		...this.#chainReads?.reads
	});
	failed = $derived(this.#chainReads?.failed ?? {});

	// Live figures where they have landed; the indexed ones until then, so the
	// position still renders before the reads land
	troves = $derived.by<Loan[]>(() => this.rawTroves.map((trove) => formatLive(trove, this)));

	// Troves that still exist on-chain. Includes `redeemed`: the subgraph sets
	// that on any redemption, partial or full, so filtering it out hides loans
	// that still hold collateral and debt (see isLiveTroveStatus).
	activeTroves = $derived(this.troves.filter((t) => isLiveTroveStatus(t.status)));

	// Total debt across all troves
	totalDebt = $derived(this.activeTroves.reduce((sum, t) => sum + t.debt, 0n));

	/**
	 * Read the borrower's troves again, without waiting: the listing, the
	 * check for loans it lacks, and their live figures
	 */
	refresh(borrower: string): void {
		// Drop the previous account's troves before the first await, not after
		// the new ones arrive. The loan page looks its trove up by the coll/trove
		// params in the URL and submits with whatever the connected wallet is, so
		// a trove left on screen across a switch pairs the new signer with the old
		// account's troveId — and BorrowerOperations lets *anyone* add collateral
		// or repay a trove whose addManager is unset (which is how this app opens
		// them), so that transaction would succeed and fund the previous account's
		// position. Clearing here also covers a failed fetch, which otherwise
		// leaves the stale trove on screen indefinitely.
		//
		// Only on a real change of borrower: blanking on every refresh would drop
		// a rendered position each time the page polls.
		const key = borrower.toLowerCase();
		if (this.#borrower !== key) {
			this.#clearBorrower();
			this.#borrower = key;
		}

		void this.#fetches.run(async (step) => {
			let listing;
			try {
				listing = await step(this.#listing.freshValue(borrower as Address));
			} catch {
				// Both sources failed: what was listed stays, with the error
				return;
			}

			// A chain listing carries the live reads its rows were built from
			// (#chainReads): nothing is read again, and the live figures read
			// before it, older than its own, go (a read in progress too)
			if (listing.source === 'chain') {
				this.#live.forget();
				return;
			}

			// Deliberately not awaited: the indexed position renders immediately
			// and the live figures replace it when the reads land.
			const liveRead = this.#readLive();

			// The subgraph runs behind the chain and is the only thing that said
			// which loans exist: a list shorter than what the account holds is
			// completed from the chain. Awaited, so `loading` covers it. A check
			// that fails leaves the one shown standing
			const found = await step(
				this.#unindexed
					.freshValue({ borrower: borrower as Address, indexed: listing.rows })
					.catch(() => this.#unindexed.current)
			);

			// Their rows start from a live read; the next one covers them all. It
			// waits for the first, which would otherwise be the read it joins, and
			// `loading` doesn't
			if ((found?.rows.length ?? 0) > 0) {
				void step(liveRead).then(() => this.#readLive());
			}
		});
	}

	/** The troves whose live figures are read: the open ones, listed now */
	#liveTargets(): { branchId: BranchId; troveId: string }[] {
		return this.rawTroves
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => ({ branchId: troveBranch(t), troveId: t.troveId }));
	}

	/** The borrower's troves as the chain lists them, plus any added by id */
	async #listFromChain(borrower: Address) {
		const owned = await findOwnerTroves(borrower);
		const { targets, unlisted } = chainTargets(owned, this.#manual);
		const results = await readLive(targets);
		// Each row starts from its trove's live read, which then stands in for
		// the indexed figures; a trove that can't be read is counted unlisted
		const { rows, failures } = chainRows(results, borrower);
		return {
			source: 'chain' as const,
			rows,
			unlisted: unlisted + failures,
			live: { targets, results }
		};
	}

	/**
	 * Read the live figures of the loans listed again, without waiting: their
	 * debt, collateral and zombie flags, from the chain, so it doesn't wait on
	 * the subgraph's indexing
	 */
	refreshLive(): void {
		if (this.#borrower) this.#live.refresh();
	}

	// The live figures as they are now, for a refresh that waits on them; a
	// failed read is shown on the troves, which say their figures failed
	async #readLive(): Promise<void> {
		if (this.#borrower) await this.#live.freshValue().catch(() => undefined);
	}

	/**
	 * Read the live figures again once a block while a page shows them: a
	 * redemption, a liquidation or interest landed by someone else's
	 * transaction stayed off screen until the page was left. Returns the stop.
	 */
	keepLiveFresh(): () => void {
		return this.#live.keepFresh(BLOCK_TIME_MS);
	}

	/**
	 * Add one of the borrower's troves by id, for one the chain-only listing
	 * missed. Only a live trove whose NFT the borrower holds is added: anyone
	 * can top up or repay a trove, so a stranger's must never show as theirs.
	 * Throws when the chain can't be read.
	 */
	async addTrove(idText: string): Promise<TroveLookup> {
		const borrower = this.#borrower;
		if (!borrower) return { kind: 'notFound' };
		const lookup = await findTroveById(idText, borrower as Address);
		if (lookup.kind !== 'found' || this.#borrower !== borrower) return lookup;

		const { branchId, troveId } = lookup;
		const key = liveKey(branchId, troveIdHex(troveId));
		if (this.rawTroves.some((t) => liveKey(t.collateral.collIndex, t.troveId) === key)) {
			return lookup;
		}
		const [read] = await readLive([{ branchId, troveId: troveIdHex(troveId) }]);
		if (read?.status !== 'fulfilled') throw read?.reason ?? new Error('Failed to read the trove');
		if (this.#borrower !== borrower) return lookup;

		this.#manual.push({ branchId, troveId });
		this.#added = [
			...this.#added,
			{ key, row: chainTrove(read.value, borrower), read: chainRead(read.value) }
		];
		return lookup;
	}

	/** Everything held for the current borrower; reads in progress are dropped */
	#clearBorrower() {
		this.#manual = [];
		this.#added = [];
		this.#listing.forget();
		this.#unindexed.forget();
		this.#live.forget();
	}

	/**
	 * Clear all trove data
	 */
	clear() {
		// Stop a fetch in progress, so a slow response can't repopulate after
		// disconnect.
		this.#fetches.stop();
		this.#borrower = null;
		this.#clearBorrower();
	}
}

// Export singleton instance
export const troves = new TrovesStore();
registerAccountStore(troves, () => troves.clear());
