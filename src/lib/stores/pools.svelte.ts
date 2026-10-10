import { readContracts } from '@wagmi/core';
import type { BranchId, CollateralSymbol, PoolStats } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, BRANCHES } from '#lib/web3/index.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { requireResults } from '#lib/web3/results.js';
import { poll } from '#lib/utils/poll.js';

// Svelte 5 runes-based pools store
class PoolsStore {
	// Pool stats for each branch
	pools = $state<PoolStats[]>([]);
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Latest-wins guard so a slow poll settling after a newer one can't revert
	// pool stats to an older snapshot.
	#guard = createSequenceGuard();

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
	async fetchPoolStats() {
		if (typeof window === 'undefined') return;

		const token = this.#guard.next();
		this.loading = true;
		this.error = null;

		try {
			const stats = await Promise.all(
				BRANCHES.map(async (branch) => {
					const SP = getBranchContract(branch.id as BranchId, 'StabilityPool');
					const BO = getBranchContract(branch.id as BranchId, 'BorrowerOperations');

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
						branchId: branch.id as BranchId,
						symbol: branch.symbol,
						totalDeposits,
						collBalance,
						branchDebt
					};
				})
			);

			if (!this.#guard.isCurrent(token)) return;
			this.pools = stats;
			this.lastUpdated = new Date();
		} catch (e) {
			if (!this.#guard.isCurrent(token)) return;
			this.error = e instanceof Error ? e : new Error('Failed to fetch pool stats');
			console.error('Failed to fetch pool stats:', e);
		} finally {
			if (this.#guard.isCurrent(token)) this.loading = false;
		}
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
		// Fetch immediately
		this.fetchPoolStats();

		// Set up interval, paused while the tab is hidden
		const stopPolling = poll(() => {
			this.fetchPoolStats();
		}, intervalMs);

		// Return cleanup function
		return stopPolling;
	}
}

// Export singleton instance
export const pools = new PoolsStore();
