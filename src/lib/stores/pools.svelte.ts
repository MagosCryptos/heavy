import { readContracts } from '@wagmi/core';
import type { CollateralSymbol, PoolStats } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, BRANCHES } from '#lib/web3/index.js';
import { requireResults } from '#lib/web3/results.js';
import { Remote } from '#lib/utils/remote.svelte.js';

const NO_POOLS: PoolStats[] = [];

/** Every branch's stability pool figures; throws when any of them can't be read */
function readPoolStats(): Promise<PoolStats[]> {
	return Promise.all(
		BRANCHES.map(async (branch) => {
			const SP = getBranchContract(branch.id, 'StabilityPool');
			const BO = getBranchContract(branch.id, 'BorrowerOperations');

			// A failed read throws, and the last good stats stay. A zero
			// in its place showed an empty pool, and a zero debt marked
			// the branch shielded.
			const [totalDeposits, collBalance, branchDebt] = requireResults(
				await readContracts(wagmiConfig, {
					contracts: [
						{
							...SP,
							functionName: 'getTotalBoldDeposits'
						},
						{
							...SP,
							functionName: 'getCollBalance'
						},
						{
							...BO,
							functionName: 'getEntireBranchDebt'
						}
					],
					allowFailure: true
				}),
				`${branch.symbol} pool stats`
			);

			return {
				branchId: branch.id,
				symbol: branch.symbol,
				totalDeposits,
				collBalance,
				branchDebt
			};
		})
	);
}

// Svelte 5 runes-based pools store
class PoolsStore {
	#remote = new Remote<PoolStats[]>({
		key: ['pools'],
		read: readPoolStats,
		label: 'fetch pool stats',
		fallbackMessage: 'Failed to fetch pool stats',
		invalidatedBy: 'branches'
	});

	// Pool stats for each branch
	pools = $derived(this.#remote.current ?? NO_POOLS);
	loading = $derived(this.#remote.loading);
	error = $derived(this.#remote.error);
	lastUpdated = $derived(this.#remote.lastUpdated);

	// Derived state
	totalTvl = $derived(this.pools.reduce((sum, p) => sum + p.totalDeposits, 0n));

	formattedTotalTvl = $derived(
		this.totalTvl > 0n ? (Number(this.totalTvl) / 1e18).toLocaleString() : '0'
	);

	// Branches whose stability pool covers the entire branch debt: a
	// redemption there is fully offset, so borrowers are shielded from it
	// (upstream parity: inclusive >=)
	shieldedBranches = $derived(this.pools.filter((p) => p.totalDeposits >= p.branchDebt));

	/**
	 * Fetch pool stats for all branches
	 */
	fetchPoolStats(): Promise<void> {
		return this.#remote.fetch();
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
	 * Get formatted TVL for a specific pool
	 */
	getFormattedTvl(symbol: CollateralSymbol): string {
		const pool = this.getPool(symbol);
		if (!pool || pool.totalDeposits === 0n) return '0';
		return (Number(pool.totalDeposits) / 1e18).toLocaleString(undefined, {
			maximumFractionDigits: 0
		});
	}

	/**
	 * Start auto-refresh of pool stats
	 */
	startAutoRefresh(intervalMs = 60000): () => void {
		return this.#remote.start(intervalMs);
	}
}

// Export singleton instance
export const pools = new PoolsStore();
