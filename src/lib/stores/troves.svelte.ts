import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	isLiveTroveStatus,
	troveBranch,
	type Trove,
	type TrovesByAccountResponse
} from '#lib/graphql/index.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { Remote } from '#lib/utils/remote.svelte.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { findOwnerTroves, type OwnerTrove } from '#lib/troves/chainIndex.js';
import { findTroveById, type TroveLookup } from '#lib/troves/lookup.js';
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
} from '#lib/troves/live.js';
import type { Loan } from '#lib/troves/loan.js';
import { findUnindexed, type Unindexed } from '#lib/troves/unindexed.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/invalidation.js';

// Svelte 5 runes-based troves store
class TrovesStore {
	// The borrower's troves as the subgraph lists them, or as the chain does
	// when the subgraph fails (troves/chainIndex.ts), which can miss some:
	// `unlisted` says how many, and addTrove takes one by id. A chain listing
	// carries the live reads its rows were built from. The three reads below
	// are the borrower's: a change of borrower (#clearBorrower) drops what they
	// hold and what is in progress, so one that lands late is never shown as
	// the current borrower's.
	#listing = new Remote<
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
		label: 'fetch troves',
		fallbackMessage: 'Failed to fetch troves'
	});

	// Loans the subgraph answered without, found on the chain (troves/
	// unindexed.ts): ones it hasn't indexed yet. The last check stays while
	// the next runs, and when it fails, so a refresh doesn't drop them.
	#unindexed = new Remote<Unindexed, { borrower: Address; indexed: Trove[] }>({
		key: ['troveUnindexed'],
		read: (_previous, { borrower, indexed }) => findUnindexed(borrower, indexed, this.#manual),
		label: 'check the chain for loans the subgraph lacks',
		fallbackMessage: 'Failed to check the chain for loans the subgraph lacks'
	});

	// What the chain says about each trove, keyed `${collIndex}:${troveId}`
	// (troves/live.ts); the subgraph stays the index of which troves exist.
	// A trove whose read failed keeps its earlier read and is in `failed`, so
	// the position's `figures` say 'failed' rather than 'live' until a read
	// lands again. `completeAt` is when every read of a refresh landed.
	// `prefetched` is a chain listing's own reads, so they aren't made twice.
	#live = new Remote<
		LiveState & { completeAt: Date | null },
		{
			borrower: Address;
			prefetched?: {
				targets: { branchId: BranchId; troveId: string }[];
				results: PromiseSettledResult<LiveRead>[];
			};
		}
	>({
		key: ['troveLive'],
		read: async (previous, { prefetched }) => {
			const targets = prefetched?.targets ?? this.#liveTargets();
			const results = prefetched?.results ?? (targets.length === 0 ? [] : await readLive(targets));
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
			return {
				reads,
				failed: state.failed,
				completeAt: failures === 0 ? new Date() : (previous?.completeAt ?? null)
			};
		},
		label: 'refresh live data',
		fallbackMessage: 'Failed to refresh live data'
	});

	// Troves added by id for the current borrower, with the read that found
	// them: kept across refetches, and handed to the reads that look for them
	#added = $state.raw<{ key: string; row: Trove; read: ChainRead }[]>([]);
	#manual: OwnerTrove[] = [];

	// A fetchTroves is a sequence of reads, which each Remote shows the latest
	// of: a stale one is dropped before it gives the next its borrower
	#guard = createSequenceGuard();
	#running = $state(false);

	// The borrower the loaded troves belong to, lowercased
	#borrower: string | null = null;

	// Loading covers the check for loans the subgraph lacks, so an empty list
	// isn't taken for "no loans" meanwhile
	loading = $derived(this.#running);
	error = $derived(this.#listing.error);
	lastUpdated = $derived(this.#listing.lastUpdated);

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

	reads = $derived<Record<string, ChainRead>>({
		...Object.fromEntries(this.#added.map(({ key, read }) => [key, read])),
		...this.#live.current?.reads
	});
	failed = $derived(this.#live.current?.failed ?? {});

	// When every live read of the last refresh landed
	liveDataUpdatedAt = $derived(this.#live.current?.completeAt ?? null);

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
	 * Fetch all troves for a specific borrower address
	 */
	async fetchTroves(borrower: string) {
		if (typeof window === 'undefined') return;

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

		const token = this.#guard.next();
		this.#running = true;
		let foundMore = false;
		let liveRead: Promise<void> | null = null;

		try {
			await this.#listing.fetch(borrower as Address);
			if (!this.#guard.isCurrent(token)) return;
			const listing = this.#listing.current;
			// Both sources failed: what was listed stays, with the error
			if (this.#listing.error || !listing) return;

			if (listing.source === 'chain') {
				// Its own live reads: nothing is read again
				await this.#live.fetch({ borrower: borrower as Address, prefetched: listing.live });
				return;
			}

			// Deliberately not awaited: the indexed position renders immediately
			// and the live figures replace it when the reads land.
			liveRead = this.fetchLiveData();

			// The subgraph runs behind the chain and is the only thing that said
			// which loans exist: a list shorter than what the account holds is
			// completed from the chain. Awaited, so `loading` covers it.
			await this.#unindexed.fetch({ borrower: borrower as Address, indexed: listing.rows });
			foundMore = (this.#unindexed.current?.rows.length ?? 0) > 0;
		} finally {
			if (this.#guard.isCurrent(token)) this.#running = false;
		}

		// Their rows start from a live read; the next one covers them all. It
		// waits for the first, which would otherwise be the read it joins.
		if (foundMore && liveRead) {
			await liveRead;
			void this.fetchLiveData();
		}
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
	 * Refresh live balances and zombie flags for the currently known loans.
	 *
	 * Safe to call after a confirmed transaction: it re-reads on-chain state
	 * directly, so it does not wait on subgraph indexing.
	 */
	async fetchLiveData() {
		if (typeof window === 'undefined') return;
		if (!this.#borrower) return;
		await this.#live.fetch({ borrower: this.#borrower as Address });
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

	/**
	 * Get active trove for a specific collateral (assumes one per collateral)
	 */
	getActiveTroveByCollateral(collateralSymbol: string): Loan | undefined {
		return this.activeTroves.find((t) => t.collateralSymbol === collateralSymbol);
	}

	/**
	 * Check if user has any active troves
	 */
	hasActiveTroves(): boolean {
		return this.activeTroves.length > 0;
	}

	/** Everything held for the current borrower; reads in progress are dropped */
	#clearBorrower() {
		this.#manual = [];
		this.#added = [];
		this.#listing.clear();
		this.#unindexed.clear();
		this.#live.clear();
	}

	/**
	 * Clear all trove data
	 */
	clear() {
		// Invalidate any in-flight fetch so a slow response can't repopulate
		// after disconnect.
		this.#guard.invalidate();
		this.#running = false;
		this.#borrower = null;
		this.#clearBorrower();
	}
}

// Export singleton instance
export const troves = new TrovesStore();
registerAccountStore(troves, () => troves.clear());

// A transaction changed the account's loans: read them from the chain again,
// not from the subgraph, which is behind
onInvalidate('loans', () => troves.fetchLiveData());
