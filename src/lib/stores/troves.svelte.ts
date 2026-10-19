import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	isLiveTroveStatus,
	troveBranch,
	type Trove,
	type TrovesByAccountResponse
} from '#lib/graphql/index.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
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
	type LiveRead
} from '#lib/troves/live.js';
import type { Loan } from '#lib/troves/loan.js';
import { findUnindexed, type Unindexed } from '#lib/troves/unindexed.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/invalidation.js';

// Svelte 5 runes-based troves store
class TrovesStore {
	// Raw troves from subgraph
	rawTroves = $state<Trove[]>([]);

	// Loading and error states
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// What the chain says about each trove, keyed `${collIndex}:${troveId}`
	// (troves/live.ts). The subgraph stays the index of which troves exist.
	reads = $state<Record<string, ChainRead>>({});

	// Troves whose latest read failed, keyed the same way. Their `reads` entry
	// is from an earlier read (or absent), so the position's `figures` say
	// 'failed' rather than 'live' until a read lands again.
	failed = $state<Record<string, boolean>>({});

	// When every live read of the last refresh landed
	liveDataUpdatedAt = $state<Date | null>(null);

	// Where the list came from. When the subgraph fails, the account's troves
	// are looked up on the chain (troves/chainIndex.ts), which can miss some:
	// unlistedCount says how many, and addTrove takes one by id.
	source = $state<'subgraph' | 'chain'>('subgraph');
	unlistedCount = $state(0);

	// Loans the subgraph answered without, found on the chain (troves/
	// unindexed.ts): ones it hasn't indexed yet. They are in `troves` already.
	unindexedCount = $state(0);

	// Troves added by id for the current borrower, kept across refetches
	#manual: OwnerTrove[] = [];

	// The loans the chain supplied that the subgraph lacked, as of the last
	// check, kept so that a refresh doesn't drop them while it runs again
	#unindexed: Trove[] = [];

	// Latest-wins guard: a slow fetchTroves for a previous account must not
	// overwrite a newer one (wallet A→B switch fires two concurrent fetches).
	#guard = createSequenceGuard();
	#liveGuard = createSequenceGuard();

	// The borrower the loaded troves belong to, lowercased. Ordering alone can't
	// make an account switch safe: until the new account's query lands, the
	// store still holds the previous account's troves, and the loan page renders
	// whatever it can find (see fetchTroves).
	#borrower: string | null = null;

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
			this.#borrower = key;
			this.rawTroves = [];
			this.reads = {};
			this.failed = {};
			this.liveDataUpdatedAt = null;
			this.lastUpdated = null;
			this.source = 'subgraph';
			this.unlistedCount = 0;
			this.unindexedCount = 0;
			this.#manual = [];
			this.#unindexed = [];
		}

		const token = this.#guard.next();
		this.loading = true;
		this.error = null;

		try {
			const response = await graphQuery<TrovesByAccountResponse>(TROVES_BY_ACCOUNT, {
				borrower: borrower.toLowerCase()
			});
			const data = { troves: knownBranchTroves(response.troves) };

			if (!this.#guard.isCurrent(token)) return; // superseded by a newer fetch
			// The subgraph's loans render at once, with any the chain supplied
			// last time that it still lacks, so a refresh doesn't drop them
			const indexedKeys = new Set(
				data.troves.map((t) => liveKey(t.collateral.collIndex, t.troveId))
			);
			const carried = this.#unindexed.filter(
				(t) => !indexedKeys.has(liveKey(t.collateral.collIndex, t.troveId))
			);
			this.rawTroves = [...data.troves, ...carried];
			this.source = 'subgraph';
			this.lastUpdated = new Date();

			// Deliberately not awaited: the indexed position renders immediately
			// and the live figures replace it when the reads land.
			void this.fetchLiveData();

			// The subgraph runs behind the chain and is the only thing that said
			// which loans exist: a list shorter than what the account holds is
			// completed from the chain. Awaited, so `loading` covers it and an
			// empty list isn't taken for "no loans" meanwhile.
			const unindexed = await this.#findUnindexed(borrower, data.troves);
			if (!this.#guard.isCurrent(token)) return;
			this.#unindexed = unindexed.rows;
			this.unlistedCount = unindexed.missing;
			this.unindexedCount = unindexed.rows.length;
			if (unindexed.rows.length > 0 || carried.length > 0) {
				this.rawTroves = [...data.troves, ...unindexed.rows];
				// Their rows start from a live read; the next one covers them all
				if (unindexed.rows.some((t) => !carried.includes(t))) void this.fetchLiveData();
			}
		} catch (e) {
			if (!this.#guard.isCurrent(token)) return;
			console.error('Failed to fetch troves:', e);
			// The subgraph is only the index; the chain can list most troves
			// on its own
			try {
				await this.#fetchFromChain(borrower, token);
			} catch (chainError) {
				if (!this.#guard.isCurrent(token)) return;
				console.error('Failed to list troves from the chain:', chainError);
				this.error = e instanceof Error ? e : new Error('Failed to fetch troves');
			}
		} finally {
			if (this.#guard.isCurrent(token)) this.loading = false;
		}
	}

	/** What the chain holds for the borrower beyond the subgraph's list; nothing when it can't be read */
	async #findUnindexed(borrower: string, indexed: Trove[]): Promise<Unindexed> {
		try {
			return await findUnindexed(borrower as Address, indexed, this.#manual);
		} catch (error) {
			console.error('Failed to check the chain for loans the subgraph lacks:', error);
			return { rows: [], reads: [], missing: 0 };
		}
	}

	/**
	 * Refresh live balances and zombie flags for the currently known loans.
	 *
	 * Safe to call after a confirmed transaction: it re-reads on-chain state
	 * directly, so it does not wait on subgraph indexing.
	 */
	async fetchLiveData() {
		if (typeof window === 'undefined') return;

		const targets = this.rawTroves
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => ({
				branchId: troveBranch(t),
				troveId: t.troveId
			}));

		const token = this.#liveGuard.next();
		if (targets.length === 0) {
			this.reads = {};
			this.failed = {};
			return;
		}

		const results = await readLive(targets);
		if (!this.#liveGuard.isCurrent(token)) return;
		this.#applyLive(results, targets);
	}

	#applyLive(
		results: PromiseSettledResult<LiveRead>[],
		targets: { branchId: BranchId; troveId: string }[]
	) {
		const { failures, ...state } = liveState(results, targets);
		// A trove whose read failed keeps what it had. Its last live figures
		// are closer to the chain than the subgraph's, and `failed` makes the
		// position say they are old: dropping them would send it back to the
		// indexed ones, which can be a whole redemption or repayment behind.
		const reads = { ...state.reads };
		for (const key of Object.keys(state.failed)) {
			if (key in this.reads) reads[key] = this.reads[key]!;
		}
		this.reads = reads;
		this.failed = state.failed;
		if (failures === 0) this.liveDataUpdatedAt = new Date();

		if (failures > 0) {
			// Not an error state: the position stays on screen, marked
			// `figures: 'failed'`, and what acts on its figures waits for a
			// read to land.
			console.error(`Failed to refresh live data for ${failures} trove(s)`);
		}
	}

	/**
	 * The borrower's troves as the chain lists them, plus any added by id.
	 * Each row starts from its trove's live read, which then stands in for
	 * the indexed figures; a trove that can't be read is counted unlisted.
	 */
	async #fetchFromChain(borrower: string, token: number) {
		const owned = await findOwnerTroves(borrower as Address);
		if (!this.#guard.isCurrent(token)) return;
		const { targets, unlisted } = chainTargets(owned, this.#manual);

		const liveToken = this.#liveGuard.next();
		const results = await readLive(targets);
		if (!this.#guard.isCurrent(token) || !this.#liveGuard.isCurrent(liveToken)) return;

		const { rows, failures } = chainRows(results, borrower);
		this.rawTroves = rows;
		this.source = 'chain';
		this.unlistedCount = unlisted + failures;
		this.unindexedCount = 0;
		this.lastUpdated = new Date();
		this.#applyLive(results, targets);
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
		this.rawTroves = [...this.rawTroves, chainTrove(read.value, borrower)];
		this.failed = { ...this.failed, [key]: false };
		this.reads = { ...this.reads, [key]: chainRead(read.value) };
		if (this.unlistedCount > 0) this.unlistedCount--;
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

	/**
	 * Clear all trove data
	 */
	clear() {
		// Invalidate any in-flight fetch so a slow response can't repopulate
		// after disconnect.
		this.#guard.invalidate();
		this.#liveGuard.invalidate();
		this.#borrower = null;
		this.source = 'subgraph';
		this.unlistedCount = 0;
		this.unindexedCount = 0;
		this.#manual = [];
		this.#unindexed = [];
		this.reads = {};
		this.failed = {};
		this.liveDataUpdatedAt = null;
		this.rawTroves = [];
		// The cancelled fetch's finally no longer resets the flag
		this.loading = false;
		this.error = null;
		this.lastUpdated = null;
	}
}

// Export singleton instance
export const troves = new TrovesStore();
registerAccountStore(troves, () => troves.clear());

// A transaction changed the account's loans: read them from the chain again,
// not from the subgraph, which is behind
onInvalidate('loans', () => troves.fetchLiveData());
