import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { Web3Query } from '#lib/query/index.js';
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
	activeTroves: number | null;
	entireDebt: bigint | null;
}

/**
 * Active troves and entire debt per branch, from the chain, in one multicall.
 *
 * The count is SortedTroves' size: the troves whose status is active, which
 * is what the dashboard's "Active Troves" says. TroveManager's TroveIds holds
 * the zombies too (a trove redeemed below the minimum debt stays in it), which
 * put 54 of them in the 188 shown on 2026-11-27. Reading the chain also avoids
 * paging thousands of trove ids out of the subgraph only to take their length,
 * which capped the figure at 1000, and the subgraph's `active` leaves out a
 * trove partly redeemed since its owner last acted, which it calls `redeemed`.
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
		const { activeTroves, debt } = read[id];
		figures[id] = {
			activeTroves: activeTroves === null ? null : Number(activeTroves),
			entireDebt: debt
		};
	}
	return figures;
}

// Svelte 5 runes-based protocol stats store
class ProtocolStatsStore {
	// Read apart, so neither takes the other down: the brackets are the
	// subgraph's, the branch figures the chain's. Read together, a subgraph
	// that failed, or none configured, left the dashboard's debt and trove
	// counts "—" with the chain answering.
	#brackets = new Web3Query<InterestRateBracket[]>({
		key: ['interestRateBrackets'],
		read: () => readInterestRateBrackets(),
		label: 'read the interest-rate brackets',
		invalidatedBy: 'branches'
	});
	// Summing the brackets' debt instead left out the interest accrued since
	// each trove last changed
	#figures = new Web3Query<Record<number, BranchChainFigures>>({
		key: ['protocolStatsFigures'],
		read: () => fetchBranchChainFigures(),
		label: 'read the branch figures',
		invalidatedBy: 'branches'
	});

	#interestBrackets = $derived(this.#brackets.current);
	#chainFigures = $derived(this.#figures.current);

	// Whether the brackets have been read: they back the rate readouts
	hasBrackets = $derived(this.#interestBrackets !== null);

	// The brackets' read, which the rate readouts wait on
	bracketsLoading = $derived(this.#brackets.loading);
	bracketsError = $derived(this.#brackets.error);

	// The branch figures' read, which the dashboard's totals wait on
	figuresLoading = $derived(this.#figures.loading);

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
			activeTroves: chainFigures[idx]?.activeTroves ?? null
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
	 * Redemption-risk inputs for a trove on a branch (`debtInFront`) at a rate,
	 * an 18-decimal fraction; null until the brackets have been read.
	 */
	getDebtInFront(branchId: number, rate: bigint) {
		return this.#interestBrackets ? debtInFront(this.#interestBrackets, branchId, rate) : null;
	}

	/** Debt-weighted average rate of a branch, as a percent; null until the brackets are read */
	getAverageInterestRate(branchId: number): number | null {
		return this.#interestBrackets ? averageInterestRate(this.#interestBrackets, branchId) : null;
	}

	/** Debt per rate bracket of a branch, ascending; null until the brackets are read */
	getRateChartData(branchId: number) {
		return this.#interestBrackets ? rateChartData(this.#interestBrackets, branchId) : null;
	}

	/** Read the brackets and the branch figures, each landing or failing on its own */
	async fetchStats(): Promise<void> {
		await Promise.all([this.#brackets.refresh(), this.#figures.refresh()]);
	}

	/** Read whichever of the two isn't held yet, for a page the dashboard didn't load them for */
	async ensureLoaded(): Promise<void> {
		await Promise.all([this.#brackets.ensureLoaded(), this.#figures.ensureLoaded()]);
	}

	/**
	 * Clear all stats data
	 */
	clear() {
		this.#brackets.forget();
		this.#figures.forget();
	}
}

// Export singleton instance
export const protocolStats = new ProtocolStatsStore();
