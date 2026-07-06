import { graphQuery } from '$lib/graphql';
import {
	INTEREST_RATE_BRACKETS,
	ACTIVE_TROVES_COUNT,
	COLLATERALS,
	type InterestRateBracketsResponse,
	type ActiveTrovesCountResponse,
	type CollateralsResponse,
	type BranchStats,
	type ProtocolStats
} from '$lib/graphql/queries/stats';

// Collateral symbols for formatting
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

// Svelte 5 runes-based protocol stats store
class ProtocolStatsStore {
	// Raw data from subgraph
	private interestBrackets = $state<InterestRateBracketsResponse | null>(null);
	private troveCounts = $state<ActiveTrovesCountResponse | null>(null);
	private collaterals = $state<CollateralsResponse | null>(null);

	// Loading and error states
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Computed protocol stats
	stats = $derived.by<ProtocolStats | null>(() => {
		if (!this.interestBrackets || !this.troveCounts) {
			return null;
		}

		// Aggregate debt per branch from interest rate brackets
		const debtByBranch: Record<number, bigint> = { 0: 0n, 1: 0n, 2: 0n };
		for (const bracket of this.interestBrackets.interestRateBrackets) {
			const idx = bracket.collateral.collIndex;
			debtByBranch[idx] = (debtByBranch[idx] || 0n) + BigInt(bracket.totalDebt);
		}

		// Get trove counts per branch
		const troveCountByBranch: Record<number, number> = {
			0: this.troveCounts.coll0.length,
			1: this.troveCounts.coll1.length,
			2: this.troveCounts.coll2.length
		};

		// Get min collateral ratios
		const minCollRatioByBranch: Record<number, number> = { 0: 110, 1: 120, 2: 120 };
		if (this.collaterals) {
			for (const coll of this.collaterals.collaterals) {
				// Convert 18-decimal ratio to a percentage, keeping 2 decimals.
				// Dividing by 1e16 in BigInt would truncate a fractional MCR
				// (e.g. 112.5% -> 112); scale by 1e14 then /100 to preserve it.
				minCollRatioByBranch[coll.collIndex] =
					Number(BigInt(coll.minCollRatio) / 10n ** 14n) / 100;
			}
		}

		// Build branch stats
		const branches: BranchStats[] = [0, 1, 2].map((idx) => ({
			collateralIndex: idx,
			collateralSymbol: COLLATERAL_SYMBOLS[idx] || 'UNKNOWN',
			totalDebt: debtByBranch[idx] || 0n,
			activeTroves: troveCountByBranch[idx] || 0,
			minCollRatio: minCollRatioByBranch[idx] || 110
		}));

		// Calculate totals
		const totalDebt = branches.reduce((sum, b) => sum + b.totalDebt, 0n);
		const totalActiveTroves = branches.reduce((sum, b) => sum + b.activeTroves, 0);

		return {
			branches,
			totalDebt,
			totalActiveTroves
		};
	});

	// Formatted total debt in millions
	formattedTotalDebt = $derived.by(() => {
		if (!this.stats) return null;
		const debt = Number(this.stats.totalDebt) / 1e18;
		if (debt >= 1_000_000) return `${(debt / 1_000_000).toFixed(2)}M`;
		if (debt >= 1_000) return `${(debt / 1_000).toFixed(2)}K`;
		return debt.toFixed(2);
	});

	// Get stats for a specific branch
	getBranchStats(collateralSymbol: string): BranchStats | undefined {
		return this.stats?.branches.find((b) => b.collateralSymbol === collateralSymbol);
	}

	/**
	 * Redemption-risk inputs for a trove on a branch: the debt "in front" (in
	 * lower interest-rate brackets, which redemptions consume first) and the
	 * branch's total debt. Brackets store their rate as an 18-decimal fraction
	 * floored to 0.1%, so a trove's own bracket is excluded (rate strictly less
	 * than the trove's). Returns null until bracket data has loaded.
	 *
	 * @param branchId - Collateral branch index (0=ETH, 1=WSTETH, 2=RETH)
	 * @param interestRatePercent - The trove's annual interest rate as a percent (e.g. 5.5)
	 */
	getDebtInFront(
		branchId: number,
		interestRatePercent: number
	): { debtInFront: bigint; branchTotalDebt: bigint } | null {
		if (!this.interestBrackets) return null;
		let debtInFront = 0n;
		let branchTotalDebt = 0n;
		for (const bracket of this.interestBrackets.interestRateBrackets) {
			if (bracket.collateral.collIndex !== branchId) continue;
			const debt = BigInt(bracket.totalDebt);
			branchTotalDebt += debt;
			// bracket.rate is an 18-decimal fraction (0.055 => 55000000000000000)
			const bracketRatePercent = Number(bracket.rate) / 1e16;
			if (bracketRatePercent < interestRatePercent) {
				debtInFront += debt;
			}
		}
		return { debtInFront, branchTotalDebt };
	}

	/**
	 * Debt-weighted average interest rate for a branch, as a percent (e.g. 6.2),
	 * or null when bracket data is unavailable or the branch has no debt. Used by
	 * the "(avg. x%)" one-click helper on the interest-rate field.
	 */
	getAverageInterestRate(branchId: number): number | null {
		if (!this.interestBrackets) return null;
		let weightedRateTimesDebt = 0; // sum(rateFraction * debt)
		let totalDebt = 0n;
		for (const bracket of this.interestBrackets.interestRateBrackets) {
			if (bracket.collateral.collIndex !== branchId) continue;
			const debt = BigInt(bracket.totalDebt);
			if (debt === 0n) continue;
			const rateFraction = Number(bracket.rate) / 1e18; // 0.055
			weightedRateTimesDebt += rateFraction * Number(debt);
			totalDebt += debt;
		}
		if (totalDebt === 0n) return null;
		return (weightedRateTimesDebt / Number(totalDebt)) * 100;
	}

	/**
	 * Interest-rate distribution for a branch: the debt in each rate bracket,
	 * ascending by rate, for the distribution slider. Rates are percents. Returns
	 * null when brackets are unavailable, or an empty array for a branch with no
	 * brackets (the caller renders nothing).
	 */
	getRateChartData(branchId: number): { rate: number; debt: bigint }[] | null {
		if (!this.interestBrackets) return null;
		return this.interestBrackets.interestRateBrackets
			.filter((bracket) => bracket.collateral.collIndex === branchId)
			.map((bracket) => ({ rate: Number(bracket.rate) / 1e16, debt: BigInt(bracket.totalDebt) }))
			.sort((a, b) => a.rate - b.rate);
	}

	// Get formatted debt for a branch
	getFormattedBranchDebt(collateralSymbol: string): string {
		const branch = this.getBranchStats(collateralSymbol);
		if (!branch) return '-';
		const debt = Number(branch.totalDebt) / 1e18;
		if (debt >= 1_000_000) return `${(debt / 1_000_000).toFixed(1)}M`;
		if (debt >= 1_000) return `${(debt / 1_000).toFixed(1)}K`;
		return debt.toFixed(0);
	}

	/**
	 * Fetch all protocol stats from subgraph
	 */
	async fetchStats() {
		if (typeof window === 'undefined') return;

		this.loading = true;
		this.error = null;

		try {
			// Fetch all data in parallel
			const [bracketsData, trovesData, collateralsData] = await Promise.all([
				graphQuery<InterestRateBracketsResponse>(INTEREST_RATE_BRACKETS),
				graphQuery<ActiveTrovesCountResponse>(ACTIVE_TROVES_COUNT),
				graphQuery<CollateralsResponse>(COLLATERALS)
			]);

			this.interestBrackets = bracketsData;
			this.troveCounts = trovesData;
			this.collaterals = collateralsData;
			this.lastUpdated = new Date();
		} catch (e) {
			this.error = e instanceof Error ? e : new Error('Failed to fetch protocol stats');
			console.error('Failed to fetch protocol stats:', e);
		} finally {
			this.loading = false;
		}
	}

	/**
	 * Clear all stats data
	 */
	clear() {
		this.interestBrackets = null;
		this.troveCounts = null;
		this.collaterals = null;
		this.error = null;
		this.lastUpdated = null;
	}
}

// Export singleton instance
export const protocolStats = new ProtocolStatsStore();
