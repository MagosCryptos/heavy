import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	ACTIVE_TROVES_BY_ACCOUNT,
	BORROWER_INFO,
	formatTrove,
	isLiveTroveStatus,
	type TroveStatus,
	calculateCollateralRatio,
	type Trove,
	type TrovesByAccountResponse,
	type BorrowerInfoResponse,
	type FormattedTrove
} from '#lib/graphql/index.js';
import { prices } from './prices.svelte';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
// Imported by module path, not the $lib/transactions barrel: that barrel pulls
// in the transaction context, which imports this store.
import {
	getLatestTroveData,
	getTroveBatchManager,
	getTroveStatus,
	TROVE_STATUS_CLOSED_BY_OWNER,
	TROVE_STATUS_CLOSED_BY_LIQUIDATION,
	TROVE_STATUS_ZOMBIE,
	type LatestTroveData
} from '#lib/transactions/troveData.js';
import type { BranchId } from '#lib/types/index.js';

// Collateral symbols for formatting
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

const liveKey = (collIndex: number, troveId: string) => `${collIndex}:${troveId}`;

// Svelte 5 runes-based troves store
class TrovesStore {
	// Raw troves from subgraph
	rawTroves = $state<Trove[]>([]);

	// Loading and error states
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Borrower info
	borrowerInfo = $state<{ troves: number; trovesByCollateral: number[] } | null>(null);

	// Live on-chain balances, keyed `${collIndex}:${troveId}`.
	//
	// The subgraph indexes events, so its `debt` and `deposit` are whatever they
	// were at the last operation on that trove. Interest keeps accruing with no
	// event, and a liquidation elsewhere on the branch redistributes debt and
	// collateral onto this trove silently — so the indexed figures drift below
	// the real position and understate risk. The subgraph stays the index of
	// which troves exist; TroveManager.getLatestTroveData is the source of what
	// they currently hold.
	liveData = $state<Record<string, LatestTroveData>>({});

	// On-chain zombie flags, keyed the same way. Separate from liveData because
	// it comes from a different call (getTroveStatus) and a stale/absent entry
	// must read as "unknown", not "not a zombie".
	zombieFlags = $state<Record<string, boolean>>({});

	// Troves the chain reports closed, keyed the same way, as the subgraph
	// status they will get. The subgraph lists a trove as active until it
	// indexes the close, and in the meantime the loan page went on offering
	// to adjust it and counted it among the account's open loans.
	closedOnChain = $state<Record<string, TroveStatus>>({});

	// On-chain batch managers, keyed the same way; null means "manages its own
	// rate". The subgraph indexes batch membership from events, so after a
	// confirmed join or removal it keeps reporting the old answer until it
	// catches up — and the rate form picks its submit path from that answer, so
	// a stale one sends removeFromBatch for a trove no longer in a batch (or the
	// plain rate adjustment for one that now is). Both revert. An absent entry
	// reads as "unknown", so the indexed value is used until the read lands.
	batchManagers = $state<Record<string, string | null>>({});
	liveDataUpdatedAt = $state<Date | null>(null);

	// Latest-wins guard: a slow fetchTroves for a previous account must not
	// overwrite a newer one (wallet A→B switch fires two concurrent fetches).
	#guard = createSequenceGuard();
	#liveGuard = createSequenceGuard();

	// The borrower the loaded troves belong to, lowercased. Ordering alone can't
	// make an account switch safe: until the new account's query lands, the
	// store still holds the previous account's troves, and the loan page renders
	// whatever it can find (see fetchTroves).
	#borrower: string | null = null;

	// Formatted troves with calculated values
	troves = $derived.by<FormattedTrove[]>(() => {
		return this.rawTroves.map((trove) => {
			const formatted = formatTrove(trove, COLLATERAL_SYMBOLS);

			// Prefer live balances where we have them; fall back to the indexed
			// ones so the position still renders before the reads land.
			const key = liveKey(formatted.collateralIndex, formatted.troveId);
			formatted.isZombie = this.zombieFlags[key] ?? null;
			formatted.status = this.closedOnChain[key] ?? formatted.status;

			if (key in this.batchManagers) {
				const liveManager = this.batchManagers[key];
				formatted.batchManager = liveManager;
				formatted.isInBatch = liveManager !== null;
			}

			const live = this.liveData[key];
			if (live) {
				formatted.debt = live.entireDebt;
				formatted.deposit = live.entireColl;
				// For a batched trove the contract already reports the batch's
				// rate here, so this stays correct for delegated loans too.
				formatted.interestRate = live.annualInterestRate;
				formatted.interestRatePercent = (Number(live.annualInterestRate) / 1e18) * 100;
				// Drives the rate form's "free until" cooldown readout; the
				// subgraph has no equivalent field.
				formatted.lastInterestRateAdjTime = live.lastInterestRateAdjTime;
			}

			// Calculate collateral ratio if we have price data
			const price = prices.getRawPrice(formatted.collateralSymbol as 'ETH' | 'WSTETH' | 'RETH');
			if (price !== undefined) {
				formatted.collateralRatio = calculateCollateralRatio(
					formatted.deposit,
					formatted.debt,
					price
				);
			}

			return formatted;
		});
	});

	// Troves that still exist on-chain. Includes `redeemed`: the subgraph sets
	// that on any redemption, partial or full, so filtering it out hides loans
	// that still hold collateral and debt (see isLiveTroveStatus).
	activeTroves = $derived(this.troves.filter((t) => isLiveTroveStatus(t.status)));

	// Troves grouped by collateral
	trovesByCollateral = $derived.by(() => {
		const grouped: Record<string, FormattedTrove[]> = {
			ETH: [],
			WSTETH: [],
			RETH: []
		};
		for (const trove of this.troves) {
			if (grouped[trove.collateralSymbol]) {
				grouped[trove.collateralSymbol].push(trove);
			}
		}
		return grouped;
	});

	// Total debt across all troves
	totalDebt = $derived(this.activeTroves.reduce((sum, t) => sum + t.debt, 0n));

	// Total collateral value in USD (if prices available)
	totalCollateralValue = $derived.by(() => {
		let total = 0n;
		for (const trove of this.activeTroves) {
			const price = prices.getRawPrice(trove.collateralSymbol as 'ETH' | 'WSTETH' | 'RETH');
			if (price !== undefined) {
				total += (trove.deposit * price) / BigInt(1e18);
			}
		}
		return total;
	});

	/**
	 * Fetch all troves for a specific borrower address
	 */
	async fetchTroves(borrower: string, activeOnly = false) {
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
			this.liveData = {};
			this.zombieFlags = {};
			this.closedOnChain = {};
			this.batchManagers = {};
			this.liveDataUpdatedAt = null;
			this.borrowerInfo = null;
			this.lastUpdated = null;
		}

		const token = this.#guard.next();
		this.loading = true;
		this.error = null;

		try {
			const query = activeOnly ? ACTIVE_TROVES_BY_ACCOUNT : TROVES_BY_ACCOUNT;
			const data = await graphQuery<TrovesByAccountResponse>(query, {
				borrower: borrower.toLowerCase()
			});

			if (!this.#guard.isCurrent(token)) return; // superseded by a newer fetch
			this.rawTroves = data.troves;
			this.lastUpdated = new Date();

			// Deliberately not awaited: the indexed position renders immediately
			// and the live figures replace it when the reads land.
			void this.fetchLiveData();
		} catch (e) {
			if (!this.#guard.isCurrent(token)) return;
			this.error = e instanceof Error ? e : new Error('Failed to fetch troves');
			console.error('Failed to fetch troves:', e);
		} finally {
			if (this.#guard.isCurrent(token)) this.loading = false;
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
				branchId: t.collateral.collIndex as BranchId,
				troveId: t.troveId
			}));

		const token = this.#liveGuard.next();
		if (targets.length === 0) {
			this.liveData = {};
			this.zombieFlags = {};
			this.closedOnChain = {};
			this.batchManagers = {};
			return;
		}

		// Settled, not all-or-nothing: one unreadable trove must not blank the
		// live figures for every other loan the user holds.
		const results = await Promise.allSettled(
			targets.map(async (t) => {
				const [data, status, batchManager] = await Promise.all([
					getLatestTroveData(t.branchId, BigInt(t.troveId)),
					getTroveStatus(t.branchId, BigInt(t.troveId)),
					getTroveBatchManager(t.branchId, BigInt(t.troveId))
				]);
				return { key: liveKey(t.branchId, t.troveId), data, status, batchManager };
			})
		);

		if (!this.#liveGuard.isCurrent(token)) return;

		const liveData: Record<string, LatestTroveData> = {};
		const zombieFlags: Record<string, boolean> = {};
		const closedOnChain: Record<string, TroveStatus> = {};
		const batchManagers: Record<string, string | null> = {};
		let failures = 0;

		for (const result of results) {
			if (result.status === 'fulfilled') {
				const { key, status } = result.value;
				liveData[key] = result.value.data;
				zombieFlags[key] = status === TROVE_STATUS_ZOMBIE;
				if (status === TROVE_STATUS_CLOSED_BY_OWNER) closedOnChain[key] = 'closed';
				if (status === TROVE_STATUS_CLOSED_BY_LIQUIDATION) closedOnChain[key] = 'liquidated';
				batchManagers[key] = result.value.batchManager;
			} else {
				failures++;
			}
		}

		this.liveData = liveData;
		this.zombieFlags = zombieFlags;
		this.closedOnChain = closedOnChain;
		this.batchManagers = batchManagers;
		this.liveDataUpdatedAt = new Date();

		if (failures > 0) {
			// Non-fatal: the indexed figures remain on screen for the loans that
			// failed. Surfacing an error would replace a rendered position with
			// an error state over what is only a staleness problem.
			console.error(`Failed to refresh live data for ${failures} trove(s)`);
		}
	}

	/**
	 * Fetch borrower info (trove counts)
	 */
	async fetchBorrowerInfo(borrower: string) {
		if (typeof window === 'undefined') return;

		try {
			const data = await graphQuery<BorrowerInfoResponse>(BORROWER_INFO, {
				id: borrower.toLowerCase()
			});

			if (data.borrowerInfo) {
				this.borrowerInfo = {
					troves: data.borrowerInfo.troves,
					trovesByCollateral: data.borrowerInfo.trovesByCollateral
				};
			} else {
				this.borrowerInfo = { troves: 0, trovesByCollateral: [0, 0, 0] };
			}
		} catch (e) {
			console.error('Failed to fetch borrower info:', e);
		}
	}

	/**
	 * Get a specific trove by collateral and trove ID
	 */
	getTrove(collateralIndex: number, troveId: string): FormattedTrove | undefined {
		return this.troves.find((t) => t.collateralIndex === collateralIndex && t.troveId === troveId);
	}

	/**
	 * Get active trove for a specific collateral (assumes one per collateral)
	 */
	getActiveTroveByCollateral(collateralSymbol: string): FormattedTrove | undefined {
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
		this.liveData = {};
		this.zombieFlags = {};
		this.closedOnChain = {};
		this.batchManagers = {};
		this.liveDataUpdatedAt = null;
		this.rawTroves = [];
		this.borrowerInfo = null;
		// The cancelled fetch's finally no longer resets the flag
		this.loading = false;
		this.error = null;
		this.lastUpdated = null;
	}
}

// Export singleton instance
export const troves = new TrovesStore();
