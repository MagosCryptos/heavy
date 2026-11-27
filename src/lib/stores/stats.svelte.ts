import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import {
	readInterestRateBrackets,
	debtInFront,
	averageInterestRate,
	rateChartData
} from '#lib/internals/troves/brackets.js';
import type {
	InterestRateBracket,
	BranchStats,
	ProtocolStats
} from '#lib/internals/graphql/queries/stats.js';

/** What the chain says of one branch; null for a figure whose read failed */
interface BranchChainFigures {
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
async function fetchBranchChainFigures(): Promise<Record<number, BranchChainFigures>> {
	const read = await readBranchFigures();

	const figures: Record<number, BranchChainFigures> = {};
	for (const { id } of BRANCHES) {
		const { troveCount, debt } = read[id];
		figures[id] = {
			troveCount: troveCount === null ? null : Number(troveCount),
			entireDebt: debt
		};
	}
	return figures;
}

/** What one fetch of the stats reads: all of it lands, or none of it */
interface StatsRead {
	brackets: InterestRateBracket[];
	// Open-trove count and entire debt per branch, read from TroveManager.
	// Counting subgraph rows instead meant downloading up to 1000 trove ids per
	// branch and reporting a number that silently stopped growing at the cap,
	// and summing the brackets' debt left out the interest accrued since each
	// trove last changed.
	chainFigures: Record<number, BranchChainFigures>;
}

async function readStats(): Promise<StatsRead> {
	// Fetch all data in parallel
	const [brackets, chainFigures] = await Promise.all([
		readInterestRateBrackets(),
		fetchBranchChainFigures()
	]);
	return { brackets, chainFigures };
}

// Svelte 5 runes-based protocol stats store
class ProtocolStatsStore {
	#figures = new CachedResource<StatsRead>({
		key: ['protocolStats'],
		read: readStats,
		label: 'fetch protocol stats',
		fallbackMessage: 'Failed to fetch protocol stats',
		invalidatedBy: 'branches'
	});

	// Raw data from subgraph
	#interestBrackets = $derived(this.#figures.current?.brackets ?? null);
	#chainFigures = $derived(this.#figures.current?.chainFigures ?? null);

	// Whether the brackets have been read: they back the rate readouts
	hasBrackets = $derived(this.#interestBrackets !== null);

	// Loading and error states
	loading = $derived(this.#figures.loading);
	error = $derived(this.#figures.error);
	lastUpdated = $derived(this.#figures.lastUpdated);

	// Computed protocol stats
	stats = $derived.by<ProtocolStats | null>(() => {
		if (!this.#chainFigures) {
			return null;
		}
		const chainFigures = this.#chainFigures;

		// Build branch stats
		const branches: BranchStats[] = BRANCHES.map(({ id: idx, symbol }) => ({
			collateralIndex: idx,
			collateralSymbol: symbol,
			totalDebt: chainFigures[idx]?.entireDebt ?? null,
			activeTroves: chainFigures[idx]?.troveCount ?? null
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

	/**
	 * Redemption-risk inputs for a trove on a branch (`debtInFront`); null until
	 * the brackets have been read.
	 */
	getDebtInFront(branchId: number, interestRatePercent: number) {
		return this.#interestBrackets
			? debtInFront(this.#interestBrackets, branchId, interestRatePercent)
			: null;
	}

	/** Debt-weighted average rate of a branch, as a percent; null until the brackets are read */
	getAverageInterestRate(branchId: number): number | null {
		return this.#interestBrackets ? averageInterestRate(this.#interestBrackets, branchId) : null;
	}

	/** Debt per rate bracket of a branch, ascending; null until the brackets are read */
	getRateChartData(branchId: number) {
		return this.#interestBrackets ? rateChartData(this.#interestBrackets, branchId) : null;
	}

	/**
	 * Fetch all protocol stats from subgraph
	 */
	fetchStats(): Promise<void> {
		return this.#figures.fetch();
	}

	/**
	 * Clear all stats data
	 */
	clear() {
		this.#figures.clear();
	}
}

// Export singleton instance
export const protocolStats = new ProtocolStatsStore();
