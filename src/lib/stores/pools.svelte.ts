import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '@wagmi/core';
import type { CollateralSymbol, PoolStats } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import { poolShare, previewSpChange } from '#lib/internals/protocol/rules.js';

const NO_POOLS: PoolStats[] = [];

/**
 * Every branch's stability pool figures, in one multicall, with each branch's
 * debt from the read the safety-mode and protocol stats share. Throws when
 * any of them can't be read: the last good stats stay, where a zero in its
 * place showed an empty pool, and a zero debt marked the branch shielded.
 */
async function readPoolStats(): Promise<PoolStats[]> {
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

// Svelte 5 runes-based pools store
class PoolsStore {
	#poolStats = new CachedResource<PoolStats[]>({
		key: ['pools'],
		read: readPoolStats,
		label: 'fetch pool stats',
		fallbackMessage: 'Failed to fetch pool stats',
		invalidatedBy: 'branches'
	});

	// Pool stats for each branch
	pools = $derived(this.#poolStats.current ?? NO_POOLS);
	loading = $derived(this.#poolStats.loading);
	error = $derived(this.#poolStats.error);
	lastUpdated = $derived(this.#poolStats.lastUpdated);

	// Branches whose stability pool covers the entire branch debt: a
	// redemption there is fully offset, so borrowers are shielded from it
	// (upstream parity: inclusive >=)
	shieldedBranches = $derived(this.pools.filter((p) => p.totalDeposits >= p.branchDebt));

	/**
	 * Fetch pool stats for all branches
	 */
	fetchPoolStats(): Promise<void> {
		return this.#poolStats.fetch();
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

	/** Read the pool stats again every five blocks: no form acts on them */
	startAutoRefresh(): () => void {
		return this.#poolStats.start(SLOW_REFRESH_MS);
	}
}

// Export singleton instance
export const pools = new PoolsStore();
