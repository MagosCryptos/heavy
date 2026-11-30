import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	troveBranch,
	type Trove,
	type TrovesByAccountResponse
} from '#lib/internals/graphql/index.js';
import { Web3Value } from '#lib/query/index.js';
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
import { wallet } from './wallet.svelte.js';

// The borrower's troves as the subgraph lists them, or as the chain does when
// the subgraph fails (troves/chainIndex.ts), which can miss some: `unlisted`
// says how many, and addTrove takes one by id. A chain listing carries the
// live reads its rows were built from.
interface Listing {
	source: 'subgraph' | 'chain';
	rows: Trove[];
	unlisted: number;
	live?: {
		targets: { branchId: BranchId; troveId: string }[];
		results: PromiseSettledResult<LiveRead>[];
	};
}

// A trove added by id, for the borrower it was added for, with the read that found it
interface Added {
	borrower: string;
	owner: OwnerTrove;
	key: string;
	row: Trove;
	read: ChainRead;
}

const NO_UNINDEXED: Unindexed = { rows: [], reads: [], missing: 0 };

// Svelte 5 runes-based troves store
class TrovesStore {
	// The three reads below are the connected borrower's: each names the
	// borrower in its key, so another account's is never shown as this one's,
	// and each is read while a page shows the loans. No page asks for them.

	// The listing: the subgraph's, else the chain's
	#listing = new Web3Value<Listing>({
		label: 'fetch troves',
		source: () => {
			const borrower = wallet.address;
			if (!borrower) return null;
			return {
				key: ['troveListing', borrower.toLowerCase()],
				read: () => this.#list(borrower)
			};
		}
	});

	// Loans the subgraph answered without, found on the chain (troves/
	// unindexed.ts): ones it hasn't indexed yet. The check is for a listing, so
	// its read asks for the listing as it is now, which joins the read of it
	// in progress: neither page nor store puts the two in order. The last
	// check stays while the next runs, and when it or the listing fails, so a
	// refresh doesn't drop the loans it found. A chain listing needs none.
	#unindexed = new Web3Value<Unindexed>({
		label: 'check the chain for loans the subgraph lacks',
		source: () => {
			const borrower = wallet.address;
			if (!borrower) return null;
			return {
				key: ['troveUnindexed', borrower.toLowerCase()],
				read: async (previous: Unindexed | null) => {
					const listing = await this.#listing.freshValue().catch(() => null);
					if (!listing) return previous ?? NO_UNINDEXED;
					if (listing.source === 'chain') return NO_UNINDEXED;
					return findUnindexed(borrower, listing.rows, this.#manual(borrower));
				}
			};
		}
	});

	// What the chain says about each open trove listed, keyed
	// `${collIndex}:${troveId}` (troves/live.ts); the subgraph stays the index
	// of which troves exist. Read for the troves listed (they are in its key,
	// so a loan the check found, or one added by id, reads them all again),
	// once a block while a page shows the loans (a redemption, a liquidation or
	// interest landed by someone else's transaction), and after a transaction
	// that changes the loans. A trove whose read failed keeps its earlier read
	// and is in `failed`, so the position's `figures` say 'failed' rather than
	// 'live' until a read lands again.
	#live = new Web3Value<LiveState>({
		label: 'refresh live data',
		source: () => {
			const borrower = wallet.address;
			const targets = this.#liveTargets();
			if (!borrower || targets.length === 0) return null;
			return {
				key: [
					'troveLive',
					borrower.toLowerCase(),
					targets.map((t) => liveKey(t.branchId, t.troveId))
				],
				read: async (previous: LiveState | null) => {
					// A chain listing read each trove to build its row: those reads
					// are its first live figures, not a second round of them
					const listed = this.#listing.current;
					if (listed?.live && this.#seededFrom !== listed) {
						this.#seededFrom = listed;
						const seed = liveState(listed.live.results, listed.live.targets);
						return { reads: seed.reads, failed: seed.failed };
					}
					const results = await readLive(targets);
					const { failures, ...state } = liveState(results, targets);
					// A trove whose read failed keeps what it had. Its last live
					// figures are closer to the chain than the subgraph's, and
					// `failed` makes the position say they are old: dropping them
					// would send it back to the indexed ones, which can be a whole
					// redemption or repayment behind.
					const reads = { ...state.reads };
					for (const key of Object.keys(state.failed)) {
						const earlier = previous?.reads[key];
						if (earlier) reads[key] = earlier;
					}
					// Not an error state: the position stays on screen, marked
					// `figures: 'failed'`, and what acts on its figures waits for a
					// read to land.
					if (failures > 0) console.error(`Failed to refresh live data for ${failures} trove(s)`);
					return { reads, failed: state.failed };
				}
			};
		},
		every: BLOCK_TIME_MS,
		invalidatedBy: 'loans'
	});

	// The chain listing whose reads the live figures last started from
	#seededFrom: Listing | null = null;

	// Troves added by id, with the read that found them: kept across
	// refetches, each for the borrower it was added for
	#added = $state.raw<Added[]>([]);

	#addedFor(borrower: string | undefined): Added[] {
		const key = borrower?.toLowerCase();
		return this.#added.filter((a) => a.borrower === key);
	}

	#manual(borrower: string): OwnerTrove[] {
		return this.#addedFor(borrower).map((a) => a.owner);
	}

	// What is worked out from the three reads: $deriveds, for their cost, each
	// behind a getter that reads the values first, since a store's $derived
	// shows nothing (Web3Value)
	#shown(): void {
		void this.#listing.current;
		void this.#unindexed.current;
		void this.#live.current;
	}

	// The loans the subgraph lists, or the chain does, with the ones the chain
	// supplied that the subgraph lacked
	#listed = $derived.by<Trove[]>(() => {
		const listing = this.#listing.current;
		if (!listing) return [];
		const found = listing.source === 'chain' ? [] : (this.#unindexed.current?.rows ?? []);
		const keys = new Set(listing.rows.map((t) => liveKey(t.collateral.collIndex, t.troveId)));
		return [
			...listing.rows,
			...found.filter((t) => !keys.has(liveKey(t.collateral.collIndex, t.troveId)))
		];
	});

	#rawTroves = $derived.by<Trove[]>(() => {
		const keys = new Set(this.#listed.map((t) => liveKey(t.collateral.collIndex, t.troveId)));
		const added = this.#addedFor(wallet.address);
		return [...this.#listed, ...added.filter((a) => !keys.has(a.key)).map((a) => a.row)];
	});

	// The chain's reads of each trove: a chain listing's own, which its rows
	// were built from, and the live read's over them, unless the listing is
	// the newer of the two: then a trove it read keeps the listing's
	#chainReads = $derived.by((): LiveState | null => {
		const live = this.#live.current;
		const fromListing = this.#listing.current?.live;
		if (!fromListing) return live;
		const { reads, failed } = liveState(fromListing.results, fromListing.targets);
		if (!live) return { reads, failed };
		const listedAt = this.#listing.updatedAt?.getTime() ?? 0;
		const liveAt = this.#live.updatedAt?.getTime() ?? 0;
		return liveAt >= listedAt
			? { reads: { ...reads, ...live.reads }, failed: live.failed }
			: { reads: { ...live.reads, ...reads }, failed };
	});

	#reads = $derived<Record<string, ChainRead>>({
		...Object.fromEntries(this.#addedFor(wallet.address).map(({ key, read }) => [key, read])),
		...this.#chainReads?.reads
	});
	#failed = $derived(this.#chainReads?.failed ?? {});

	// Live figures where they have landed; the indexed ones until then, so the
	// position still renders before the reads land
	#troves = $derived.by<Loan[]>(() =>
		this.#rawTroves.map((trove) => formatLive(trove, { reads: this.#reads, failed: this.#failed }))
	);

	// Troves that still exist on-chain. Includes `redeemed`: the subgraph sets
	// that on any redemption, partial or full, so filtering it out hides loans
	// that still hold collateral and debt (see isLiveTroveStatus).
	#activeTroves = $derived(this.#troves.filter((t) => isLiveTroveStatus(t.status)));

	/**
	 * Loading covers the check for loans the subgraph lacks, so an empty list
	 * isn't taken for "no loans" meanwhile
	 */
	get loading(): boolean {
		return this.#listing.loading || this.#unindexed.loading;
	}

	get error(): Error | null {
		return this.#listing.error;
	}

	get lastUpdated(): Date | null {
		return this.#listing.updatedAt;
	}

	/** Where the list came from */
	get source(): 'subgraph' | 'chain' {
		return this.#listing.current?.source ?? 'subgraph';
	}

	/** How many of the loans the chain supplied that the subgraph lacked: they are in `troves` */
	get unindexedCount(): number {
		return this.source === 'chain' ? 0 : (this.#unindexed.current?.rows.length ?? 0);
	}

	get rawTroves(): Trove[] {
		this.#shown();
		return this.#rawTroves;
	}

	/** TroveNFTs that neither the scans nor the subgraph listed, less those added by id */
	get unlistedCount(): number {
		this.#shown();
		const missed =
			this.source === 'chain'
				? (this.#listing.current?.unlisted ?? 0)
				: (this.#unindexed.current?.missing ?? 0);
		return Math.max(0, missed - (this.#rawTroves.length - this.#listed.length));
	}

	get reads(): Record<string, ChainRead> {
		this.#shown();
		return this.#reads;
	}

	get failed(): Record<string, boolean> {
		this.#shown();
		return this.#failed;
	}

	get troves(): Loan[] {
		this.#shown();
		return this.#troves;
	}

	get activeTroves(): Loan[] {
		this.#shown();
		return this.#activeTroves;
	}

	/** Total debt across all troves */
	get totalDebt(): bigint {
		return this.activeTroves.reduce((sum, t) => sum + t.debt, 0n);
	}

	/**
	 * Read the connected borrower's troves again, without waiting: the
	 * listing, the check for loans it lacks, and their live figures. An
	 * alert's Retry; a page that shows them has no need to ask.
	 */
	refresh(): void {
		// The check asks for the listing as it is now, so it reads both
		this.#unindexed.refresh();
		this.#live.refresh();
	}

	/** The troves whose live figures are read: the open ones, listed now */
	#liveTargets(): { branchId: BranchId; troveId: string }[] {
		return this.#rawTroves
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => ({ branchId: troveBranch(t), troveId: t.troveId }));
	}

	// The listing: the subgraph is only the index; the chain can list most
	// troves on its own
	async #list(borrower: Address): Promise<Listing> {
		try {
			const response = await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, {
				borrower: borrower.toLowerCase()
			});
			return { source: 'subgraph', rows: knownBranchTroves(response.troves), unlisted: 0 };
		} catch (e) {
			try {
				const chain = await this.#listFromChain(borrower);
				console.error('Failed to fetch troves:', e);
				return chain;
			} catch (chainError) {
				console.error('Failed to list troves from the chain:', chainError);
				throw e;
			}
		}
	}

	/** The borrower's troves as the chain lists them, plus any added by id */
	async #listFromChain(borrower: Address): Promise<Listing> {
		const owned = await findOwnerTroves(borrower);
		const { targets, unlisted } = chainTargets(owned, this.#manual(borrower));
		const results = await readLive(targets);
		// Each row starts from its trove's live read, which then stands in for
		// the indexed figures; a trove that can't be read is counted unlisted
		const { rows, failures } = chainRows(results, borrower);
		return {
			source: 'chain',
			rows,
			unlisted: unlisted + failures,
			live: { targets, results }
		};
	}

	/**
	 * Read the live figures of the loans listed again, without waiting: their
	 * debt, collateral and zombie flags, from the chain, so it doesn't wait on
	 * the subgraph's indexing. An alert's Retry.
	 */
	refreshLive(): void {
		this.#live.refresh();
	}

	/**
	 * Add one of the borrower's troves by id, for one the chain-only listing
	 * missed. Only a live trove whose NFT the borrower holds is added: anyone
	 * can top up or repay a trove, so a stranger's must never show as theirs.
	 * Throws when the chain can't be read.
	 */
	async addTrove(idText: string): Promise<TroveLookup> {
		const borrower = wallet.address?.toLowerCase();
		if (!borrower) return { kind: 'notFound' };
		const same = () => wallet.address?.toLowerCase() === borrower;
		const lookup = await findTroveById(idText, borrower as Address);
		if (lookup.kind !== 'found' || !same()) return lookup;

		const { branchId, troveId } = lookup;
		const key = liveKey(branchId, troveIdHex(troveId));
		if (this.#rawTroves.some((t) => liveKey(t.collateral.collIndex, t.troveId) === key)) {
			return lookup;
		}
		const [read] = await readLive([{ branchId, troveId: troveIdHex(troveId) }]);
		if (read?.status !== 'fulfilled') throw read?.reason ?? new Error('Failed to read the trove');
		if (!same()) return lookup;

		this.#added = [
			...this.#added,
			{
				borrower,
				owner: { branchId, troveId },
				key,
				row: chainTrove(read.value, borrower),
				read: chainRead(read.value)
			}
		];
		return lookup;
	}
}

// Export singleton instance
export const troves = new TrovesStore();
