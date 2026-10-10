// Branch shutdown detection store
// Polls TroveManager.shutdownTime per branch; a nonzero timestamp means the
// branch has been shut down (oracle failure or governance) and only trove
// closing and urgent redemptions remain possible on it

import { readContracts } from '@wagmi/core';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, BRANCHES } from '#lib/web3/index.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { poll } from '#lib/utils/poll.js';

export interface BranchShutdownStatus {
	branchId: BranchId;
	symbol: CollateralSymbol;
	shutdownTime: number; // unix seconds, 0 = active
	isShutdown: boolean;
}

class ShutdownStore {
	branchStatuses = $state<BranchShutdownStatus[]>([]);
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Latest-wins guard so a slow poll settling after a newer one can't revert
	// a branch's shutdown status to an older snapshot (flap).
	#guard = createSequenceGuard();

	// Derived: is any branch shut down?
	isAnyShutdown = $derived(this.branchStatuses.some((b) => b.isShutdown));

	// Derived: branches currently shut down
	branchesInShutdown = $derived(this.branchStatuses.filter((b) => b.isShutdown));

	// Derived: shut-down branch names (for display)
	branchNamesInShutdown = $derived(this.branchesInShutdown.map((b) => b.symbol).join(', '));

	/**
	 * Fetch shutdownTime for all branches
	 */
	async fetchShutdownStatus(): Promise<void> {
		if (typeof window === 'undefined') return;

		const token = this.#guard.next();
		this.loading = true;
		this.error = null;

		try {
			const contracts = BRANCHES.map((branch) => {
				const troveManager = getBranchContract(branch.id, 'TroveManager');
				return {
					...troveManager,
					functionName: 'shutdownTime' as const,
					args: [] as const
				};
			});

			const results = await readContracts(wagmiConfig, {
				allowFailure: true,
				contracts
			});

			const previous = this.branchStatuses;
			const statuses: BranchShutdownStatus[] = [];

			for (let i = 0; i < BRANCHES.length; i++) {
				const branch = BRANCHES[i];
				const result = results[i];

				if (result.status === 'success' && result.result !== undefined) {
					const shutdownTimeRaw = result.result as bigint;

					statuses.push({
						branchId: branch.id,
						symbol: branch.symbol,
						shutdownTime: Number(shutdownTimeRaw),
						isShutdown: shutdownTimeRaw > 0n
					});
				} else {
					// Per-call failure: preserve the last known status so a
					// shut-down branch can't silently flip back to "active" on a
					// transient RPC blip (fail closed).
					const prior = previous.find((b) => b.branchId === branch.id);
					if (prior) statuses.push(prior);
				}
			}

			if (!this.#guard.isCurrent(token)) return;
			this.branchStatuses = statuses;
			this.lastUpdated = new Date();
		} catch (e) {
			// Keep previous statuses on failure
			if (!this.#guard.isCurrent(token)) return;
			this.error = e instanceof Error ? e : new Error('Failed to fetch shutdown status');
			console.error('Failed to fetch shutdown status:', e);
		} finally {
			if (this.#guard.isCurrent(token)) this.loading = false;
		}
	}

	/**
	 * Get shutdown status for a specific branch
	 */
	getBranchStatus(branchId: BranchId): BranchShutdownStatus | undefined {
		return this.branchStatuses.find((b) => b.branchId === branchId);
	}

	/**
	 * Check if a specific branch is shut down.
	 * Fails open (false) before the first successful poll — a wrongly allowed
	 * operation reverts on-chain, matching the reference frontend.
	 */
	isBranchShutdown(branchId: BranchId): boolean {
		return this.getBranchStatus(branchId)?.isShutdown ?? false;
	}

	/**
	 * Start auto-refresh of shutdown status.
	 * 12s default matches the reference frontend's poll interval.
	 */
	startAutoRefresh(intervalMs = 12000): () => void {
		// Fetch immediately
		this.fetchShutdownStatus();

		// Set up interval, paused while the tab is hidden
		const stopPolling = poll(() => {
			this.fetchShutdownStatus();
		}, intervalMs);

		// Return cleanup function
		return stopPolling;
	}
}

export const shutdown = new ShutdownStore();
