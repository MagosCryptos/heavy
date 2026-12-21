import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { Web3Value } from '#lib/web3state/index.js';
import { SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import {
	readInterestRateBrackets,
	debtInFront,
	averageInterestRate,
	rateChartData
} from '#lib/internals/troves/brackets.js';
import type { BranchStats, ProtocolStats } from '#lib/internals/graphql/queries/stats.js';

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

// Svelte 5 runes-based protocol stats state object
class ProtocolStatsState {
	// Read apart, so neither takes the other down: the brackets are the
	// subgraph's, the branch figures the chain's. Read together, a subgraph
	// that failed, or none configured, left the dashboard's debt and trove
	// counts "—" with the chain answering.
	// The brackets are read as a page comes to show them, unless they were
	// within five blocks, and again after a transaction that changes a
	// branch's figures;
	// the figures every five blocks while shown (no form acts on them), and
	// after any transaction
	#brackets = new Web3Value({
		label: 'read the interest-rate brackets',
		read: readInterestRateBrackets,
		of: () => [],
		// The subgraph's, page by page: no period of its own, and not read
		// again after a transaction that leaves the branches as they were
		every: Infinity,
		freshFor: SLOW_REFRESH_MS,
		invalidatedBy: 'branches'
	});
	// Summing the brackets' debt instead left out the interest accrued since
	// each trove last changed
	#figures = new Web3Value({
		label: 'read the branch figures',
		read: fetchBranchChainFigures,
		of: () => [],
		every: SLOW_REFRESH_MS
	});

	// Getters, not $deriveds: a page that reads one shows what it is read
	// from, the brackets or the figures (Web3Value)

	/** Whether the brackets have been read: they back the rate readouts */
	get hasBrackets(): boolean {
		return this.#brackets.current !== null;
	}

	/** The brackets are being read, first or again: what a Retry of them says */
	get bracketsReading(): boolean {
		return this.#brackets.reading;
	}

	get bracketsError(): Error | null {
		return this.#brackets.error;
	}

	/** The branch figures' first read, which the dashboard's totals wait on */
	get figuresLoading(): boolean {
		return this.#figures.loading;
	}

	/** Computed protocol stats */
	get stats(): ProtocolStats | null {
		const chainFigures = this.#figures.current;
		if (!chainFigures) return null;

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
	}

	/**
	 * Redemption-risk inputs for a trove on a branch (`debtInFront`) at a rate,
	 * an 18-decimal fraction; null until the brackets have been read.
	 */
	getDebtInFront(branchId: number, rate: bigint) {
		const brackets = this.#brackets.current;
		return brackets ? debtInFront(brackets, branchId, rate) : null;
	}

	/** Debt-weighted average rate of a branch, as a percent; null until the brackets are read */
	getAverageInterestRate(branchId: number): number | null {
		const brackets = this.#brackets.current;
		return brackets ? averageInterestRate(brackets, branchId) : null;
	}

	/** Debt per rate bracket of a branch, ascending; null until the brackets are read */
	getRateChartData(branchId: number) {
		const brackets = this.#brackets.current;
		return brackets ? rateChartData(brackets, branchId) : null;
	}

	/** Read the brackets and the branch figures again, without waiting, each landing or failing on its own: an alert's Retry */
	refresh(): void {
		this.#brackets.refresh();
		this.#figures.refresh();
	}
}

// Export singleton instance
export const protocolStats = new ProtocolStatsState();
