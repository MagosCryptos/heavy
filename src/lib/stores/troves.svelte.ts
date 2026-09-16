import {
	graphQuery,
	TROVES_BY_ACCOUNT,
	ACTIVE_TROVES_BY_ACCOUNT,
	BORROWER_INFO,
	formatTrove,
	calculateCollateralRatio,
	type Trove,
	type TrovesByAccountResponse,
	type BorrowerInfoResponse,
	type FormattedTrove
} from '$lib/graphql';
import { prices } from './prices.svelte';
import { createSequenceGuard } from '$lib/utils/sequenceGuard';
// Imported by module path, not the $lib/transactions barrel: that barrel pulls
// in the transaction context, which imports this store.
import { getLatestTroveData, type LatestTroveData } from '$lib/transactions/troveData';
import type { BranchId } from '$lib/types';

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
	liveDataUpdatedAt = $state<Date | null>(null);

	// Latest-wins guard: a slow fetchTroves for a previous account must not
	// overwrite a newer one (wallet A→B switch fires two concurrent fetches).
	#guard = createSequenceGuard();
	#liveGuard = createSequenceGuard();

	// Formatted troves with calculated values
	troves = $derived.by<FormattedTrove[]>(() => {
		return this.rawTroves.map((trove) => {
			const formatted = formatTrove(trove, COLLATERAL_SYMBOLS);

			// Prefer live balances where we have them; fall back to the indexed
			// ones so the position still renders before the reads land.
			const live = this.liveData[liveKey(formatted.collateralIndex, formatted.troveId)];
			if (live) {
				formatted.debt = live.entireDebt;
				formatted.deposit = live.entireColl;
				// For a batched trove the contract already reports the batch's
				// rate here, so this stays correct for delegated loans too.
				formatted.interestRate = live.annualInterestRate;
				formatted.interestRatePercent = (Number(live.annualInterestRate) / 1e18) * 100;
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

	// Active troves only
	activeTroves = $derived(this.troves.filter((t) => t.status === 'active'));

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
	totalDebt = $derived(
		this.activeTroves.reduce((sum, t) => sum + t.debt, 0n)
	);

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
	 * Refresh live balances for the currently known active troves.
	 *
	 * Safe to call after a confirmed transaction: it re-reads on-chain state
	 * directly, so it does not wait on subgraph indexing.
	 */
	async fetchLiveData() {
		if (typeof window === 'undefined') return;

		const targets = this.rawTroves
			.filter((t) => t.status === 'active')
			.map((t) => ({
				branchId: t.collateral.collIndex as BranchId,
				troveId: t.troveId
			}));

		const token = this.#liveGuard.next();
		if (targets.length === 0) {
			this.liveData = {};
			return;
		}

		try {
			const results = await Promise.all(
				targets.map(async (t) => {
					const data = await getLatestTroveData(t.branchId, BigInt(t.troveId));
					return [liveKey(t.branchId, t.troveId), data] as const;
				})
			);

			if (!this.#liveGuard.isCurrent(token)) return;
			this.liveData = Object.fromEntries(results);
			this.liveDataUpdatedAt = new Date();
		} catch (e) {
			// Non-fatal: the indexed figures remain on screen. Surfacing an error
			// here would replace a rendered position with an error state over
			// what is only a staleness problem.
			if (!this.#liveGuard.isCurrent(token)) return;
			console.error('Failed to refresh live trove data:', e);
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
		return this.troves.find(
			(t) => t.collateralIndex === collateralIndex && t.troveId === troveId
		);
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
		this.liveData = {};
		this.liveDataUpdatedAt = null;
		this.rawTroves = [];
		this.borrowerInfo = null;
		this.error = null;
		this.lastUpdated = null;
	}
}

// Export singleton instance
export const troves = new TrovesStore();
