import { readContracts } from '@wagmi/core';
import { graphQuery } from '#lib/graphql/index.js';
import { wagmiConfig, getBranchContract } from '#lib/web3/index.js';
import { BRANCHES } from '#lib/web3/env.js';
import type { BranchId } from '#lib/types/index.js';
import {
	INTEREST_RATE_BRACKETS_PAGE,
	BRACKETS_PAGE_SIZE,
	COLLATERALS,
	type InterestRateBracket,
	type InterestRateBracketsResponse,
	type CollateralsResponse,
	type BranchStats,
	type ProtocolStats
} from '#lib/graphql/queries/stats.js';

// The subgraph buckets troves into interest-rate brackets 0.1% wide, keyed by
// the floored rate as an 18-decimal fraction (4.5% => 45000000000000000).
const BRACKET_STEP_WAD = 10n ** 15n; // 0.1% as an 18-decimal fraction
// Thousandths of a percent — small enough to stay exact in a double, unlike
// scaling a percent straight up to 1e18.
const MILLI_PERCENT_PER_BRACKET = 100;

/**
 * Fetch every interest-rate bracket carrying debt, following the cursor until
 * a page comes back short.
 *
 * A single `first: 1000` used to silently truncate: the query spans all three
 * branches, so once the protocol-wide bracket count passes the cap the
 * highest-rate brackets vanish for every branch at once — under-reporting
 * total debt, the debt-in-front that drives redemption risk, the debt-weighted
 * average rate, and the rate-distribution chart, with nothing on screen to say
 * numbers were missing.
 */
export async function fetchAllInterestRateBrackets(): Promise<InterestRateBracket[]> {
	const all: InterestRateBracket[] = [];
	let lastId = '';

	// Bounded so a subgraph that keeps returning full pages (an unstable
	// cursor, a schema change) can't spin forever. 100 pages is 100k brackets —
	// far past any real deployment.
	for (let page = 0; page < 100; page++) {
		const data = await graphQuery<InterestRateBracketsResponse>(INTEREST_RATE_BRACKETS_PAGE, {
			first: BRACKETS_PAGE_SIZE,
			lastId
		});
		const batch = data?.interestRateBrackets;
		if (!Array.isArray(batch)) {
			// A malformed page would otherwise blow up with an opaque TypeError
			// deep in the spread; say what actually went wrong instead.
			throw new Error('Subgraph returned no interestRateBrackets array');
		}
		all.push(...batch);
		if (batch.length < BRACKETS_PAGE_SIZE) break;
		lastId = batch[batch.length - 1].id;
	}

	return all;
}

/** What the chain says of one branch; null for a figure whose read failed */
export interface BranchChainFigures {
	troveCount: number | null;
	entireDebt: bigint | null;
}

/**
 * Open-trove count and entire debt per branch, from TroveManager, in one
 * multicall.
 *
 * TroveIds holds exactly the troves that still exist — `_closeTrove` removes
 * an id on close and on liquidation, and a redemption-zombied trove stays in
 * the array — so the count matches what the UI treats as a live loan. Reading
 * it directly also avoids paging thousands of trove ids out of the subgraph
 * only to take their length, which capped the displayed figure at 1000.
 *
 * The debt is `getEntireBranchDebt`, interest accrued to now. The subgraph's
 * brackets sum each trove's debt as last recorded, which left the dashboard's
 * figures 0.04% to 0.55% short of the chain's (2026-10-19).
 *
 * A figure whose read fails is null (unknown) rather than failing the whole
 * fetch: the other figures are still worth showing, and 0 would be a count.
 */
export async function fetchBranchChainFigures(): Promise<Record<number, BranchChainFigures>> {
	const branchIds: BranchId[] = BRANCHES.map((branch) => branch.id);

	const results = await readContracts(wagmiConfig, {
		contracts: branchIds.flatMap((id) => {
			const troveManager = getBranchContract(id, 'TroveManager');
			return [
				{ ...troveManager, functionName: 'getTroveIdsCount' as const },
				{ ...troveManager, functionName: 'getEntireBranchDebt' as const }
			];
		}),
		allowFailure: true
	});

	const figures: Record<number, BranchChainFigures> = {};
	for (const [index, id] of branchIds.entries()) {
		const count = results[index * 2]?.result as bigint | undefined;
		const debt = results[index * 2 + 1]?.result as bigint | undefined;
		figures[id] = {
			troveCount: count === undefined ? null : Number(count),
			entireDebt: debt ?? null
		};
	}
	return figures;
}

/**
 * Floor an annual rate (as a percent, e.g. 5.51) to the start of its bracket,
 * returned as an 18-decimal fraction (=> 55000000000000000 for 5.5%).
 */
export function floorRateToBracket(interestRatePercent: number): bigint {
	if (!Number.isFinite(interestRatePercent) || interestRatePercent <= 0) return 0n;
	const milliPercent = Math.round(interestRatePercent * 1000);
	const bracketIndex = Math.floor(milliPercent / MILLI_PERCENT_PER_BRACKET);
	return BigInt(bracketIndex) * BRACKET_STEP_WAD;
}

// Svelte 5 runes-based protocol stats store
class ProtocolStatsStore {
	// Raw data from subgraph
	private interestBrackets = $state<InterestRateBracketsResponse | null>(null);
	// Open-trove count and entire debt per branch, read from TroveManager.
	// Counting subgraph rows instead meant downloading up to 1000 trove ids per
	// branch and reporting a number that silently stopped growing at the cap,
	// and summing the brackets' debt left out the interest accrued since each
	// trove last changed.
	private chainFigures = $state<Record<number, BranchChainFigures> | null>(null);
	private collaterals = $state<CollateralsResponse | null>(null);

	// Loading and error states
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Computed protocol stats
	stats = $derived.by<ProtocolStats | null>(() => {
		if (!this.chainFigures) {
			return null;
		}
		const chainFigures = this.chainFigures;

		// Get min collateral ratios
		const minCollRatioByBranch: Record<number, number> = { 0: 110, 1: 120, 2: 120 };
		if (this.collaterals) {
			for (const coll of this.collaterals.collaterals) {
				// Convert 18-decimal ratio to a percentage, keeping 2 decimals.
				// Dividing by 1e16 in BigInt would truncate a fractional MCR
				// (e.g. 112.5% -> 112); scale by 1e14 then /100 to preserve it.
				minCollRatioByBranch[coll.collIndex] = Number(BigInt(coll.minCollRatio) / 10n ** 14n) / 100;
			}
		}

		// Build branch stats
		const branches: BranchStats[] = BRANCHES.map(({ id: idx, symbol }) => ({
			collateralIndex: idx,
			collateralSymbol: symbol,
			totalDebt: chainFigures[idx]?.entireDebt ?? null,
			activeTroves: chainFigures[idx]?.troveCount ?? null,
			minCollRatio: minCollRatioByBranch[idx] || 110
		}));

		// A total over a branch that couldn't be read is unknown
		const totalDebt = branches.every((b) => b.totalDebt !== null)
			? branches.reduce((sum, b) => sum + (b.totalDebt ?? 0n), 0n)
			: null;
		const totalActiveTroves = branches.every((b) => b.activeTroves !== null)
			? branches.reduce((sum, b) => sum + (b.activeTroves ?? 0), 0)
			: null;

		return {
			branches,
			totalDebt,
			totalActiveTroves
		};
	});

	// Formatted total debt in millions
	formattedTotalDebt = $derived.by(() => {
		if (!this.stats || this.stats.totalDebt === null) return null;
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
	 * branch's total debt. Returns null until bracket data has loaded.
	 *
	 * The trove's rate is floored to its own bracket before comparing, and that
	 * bracket is then excluded. Comparing brackets against the *exact* rate
	 * instead counts the trove's entire own bracket as being in front whenever
	 * the rate sits above the boundary — at 4.51% on the ETH branch that has
	 * meant crediting the whole 4.50% bucket, roughly a third of branch debt,
	 * which is easily enough to move the badge from high risk to low.
	 *
	 * Excluding the own bracket wholesale leaves the estimate conservative: the
	 * portion of that bucket genuinely ahead of the trove goes uncounted, so
	 * risk is overstated rather than understated. Splitting the bucket exactly
	 * would need per-trove data the bracket index does not carry.
	 *
	 * @param branchId - Collateral branch index (0=ETH, 1=WSTETH, 2=RETH)
	 * @param interestRatePercent - The trove's annual interest rate as a percent (e.g. 5.5)
	 */
	getDebtInFront(
		branchId: number,
		interestRatePercent: number
	): { debtInFront: bigint; branchTotalDebt: bigint } | null {
		if (!this.interestBrackets) return null;

		// Floor to the trove's own bracket using integer arithmetic. Doing this
		// in floating point misplaces boundary rates: 5.5 / 0.1 is 54.999…, so
		// Math.floor would drop a trove a whole bracket below its own.
		const flooredRate = floorRateToBracket(interestRatePercent);

		let debtInFront = 0n;
		let branchTotalDebt = 0n;
		for (const bracket of this.interestBrackets.interestRateBrackets) {
			if (bracket.collateral.collIndex !== branchId) continue;
			const debt = BigInt(bracket.totalDebt);
			branchTotalDebt += debt;
			// bracket.rate is an 18-decimal fraction (0.055 => 55000000000000000)
			if (BigInt(bracket.rate) < flooredRate) {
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
		if (!branch || branch.totalDebt === null) return '—';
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
			const [brackets, chainFigures, collateralsData] = await Promise.all([
				fetchAllInterestRateBrackets(),
				fetchBranchChainFigures(),
				graphQuery<CollateralsResponse>(COLLATERALS)
			]);

			this.interestBrackets = { interestRateBrackets: brackets };
			this.chainFigures = chainFigures;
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
		this.chainFigures = null;
		this.collaterals = null;
		this.error = null;
		this.lastUpdated = null;
	}
}

// Export singleton instance
export const protocolStats = new ProtocolStatsStore();
