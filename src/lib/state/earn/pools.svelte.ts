import { BRANCHES } from '#lib/internals/web3/env.js';
import type { CollateralSymbol, PoolStats } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { Web3Value, readContracts } from '#lib/web3state/index.js';
import { SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import {
	poolShare,
	previewSpChange,
	redemptionShielded,
	takesRedemptions
} from '#lib/internals/protocol/rules.js';
import { safetyMode } from '../protocol/safetyMode.svelte.js';
import { shutdown } from '../protocol/shutdown.svelte.js';

const NO_POOLS: PoolStats[] = [];

/**
 * Every branch's stability pool figures, in one multicall, with each branch's
 * debt from the read the safety-mode and protocol stats share. Throws when
 * any of them can't be read: the last good stats stay, where a zero in its
 * place showed an empty pool, and a zero debt marked the branch shielded.
 */
export async function readPoolStats(): Promise<PoolStats[]> {
	const [results, figures] = await Promise.all([
		readContracts(wagmiConfig, {
			contracts: BRANCHES.map((branch) => ({
				...getBranchContract(branch.id, 'StabilityPool'),
				functionName: 'getTotalBoldDeposits' as const,
				args: [] as const
			})),
			allowFailure: true
		}),
		readBranchFigures()
	]);

	return BRANCHES.map((branch, index) => {
		const label = `${branch.symbol} pool stats`;
		const result = results[index];
		if (result?.status !== 'success') {
			throw new Error(`Failed to read ${label}`, { cause: result?.error });
		}
		const totalDeposits = result.result as bigint;
		const branchDebt = figures[branch.id].debt;
		if (branchDebt === null) throw new Error(`Failed to read ${label}`);
		return { branchId: branch.id, symbol: branch.symbol, totalDeposits, branchDebt };
	});
}

// Svelte 5 runes-based pools state object
class Pools {
	// Read while something shows the pools (the redemption-shielded banner
	// does on every page) and again every five blocks: no form acts on them
	#poolStats = new Web3Value({
		label: 'fetch pool stats',
		read: readPoolStats,
		of: () => [],
		every: SLOW_REFRESH_MS
	});

	// Getters, not $deriveds: a page that reads one shows the pools (Web3Value)

	/** Pool stats for each branch */
	get pools(): PoolStats[] {
		return this.#poolStats.current ?? NO_POOLS;
	}

	get loading(): boolean {
		return this.#poolStats.loading;
	}

	get error(): Error | null {
		return this.#poolStats.error;
	}

	/**
	 * Branches a redemption takes nothing from: their stability pool covers
	 * the branch's whole debt (inclusive, as upstream) while another branch
	 * redemptions go to has debt its pool does not cover. With every such
	 * branch covered a redemption is split by debt, and none is shielded: the
	 * banner said all of them were. A branch whose ratio or shutdown is not
	 * known is promised nothing, and counts for nothing in the others' favour.
	 */
	get shieldedBranches(): PoolStats[] {
		return redemptionShielded(this.pools, (pool) => {
			const totals = safetyMode.getBranchTotals(pool.branchId);
			const status = shutdown.getBranchStatus(pool.branchId);
			return (
				totals !== null &&
				status !== undefined &&
				takesRedemptions(pool.branchId, totals, status.isShutdown)
			);
		});
	}

	/**
	 * Get pool stats for a specific symbol
	 */
	getPool(symbol: CollateralSymbol): PoolStats | undefined {
		return this.pools.find((p) => p.symbol === symbol);
	}

	/**
	 * Whether a branch is currently redemption-shielded
	 */
	isBranchShielded(symbol: CollateralSymbol): boolean {
		return this.shieldedBranches.some((p) => p.symbol === symbol);
	}

	/**
	 * A deposit's size and share of the pool, before and after a change to it;
	 * null while the pool's total isn't known. The deposit folds the unpaid
	 * BOLD yield in, and so does a withdrawal that doesn't claim.
	 */
	previewChange(
		symbol: CollateralSymbol,
		position: Parameters<typeof previewSpChange>[0],
		change: Parameters<typeof previewSpChange>[2]
	): { share: bigint | null; newDeposit: bigint; newShare: bigint | null } | null {
		const total = this.getPool(symbol)?.totalDeposits;
		if (total === undefined) return null;
		const after = previewSpChange(position, total, change);
		return {
			share: poolShare(position.deposit, total),
			newDeposit: after.deposit,
			newShare: poolShare(after.deposit, after.poolTotal)
		};
	}
}

// Export singleton instance
export const pools = new Pools();
