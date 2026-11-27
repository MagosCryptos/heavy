// Branch shutdown detection store
// Polls TroveManager.shutdownTime per branch; a nonzero timestamp means the
// branch has been shut down (oracle failure or governance) and only trove
// closing and urgent redemptions remain possible on it

import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '@wagmi/core';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/reactive/poll.js';

interface BranchShutdownStatus {
	branchId: BranchId;
	symbol: CollateralSymbol;
	shutdownTime: number; // unix seconds, 0 = active
	isShutdown: boolean;
}

const NO_STATUSES: BranchShutdownStatus[] = [];

/** shutdownTime of every branch, in one multicall */
async function readShutdownStatuses(
	previous: BranchShutdownStatus[] | null
): Promise<BranchShutdownStatus[]> {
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

	const statuses: BranchShutdownStatus[] = [];

	for (const [i, branch] of BRANCHES.entries()) {
		const result = results[i];

		if (result?.status === 'success' && result.result !== undefined) {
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
			const prior = previous?.find((b) => b.branchId === branch.id);
			if (prior) statuses.push(prior);
		}
	}

	return statuses;
}

class ShutdownStore {
	// Polls TroveManager.shutdownTime; a failed read keeps the last statuses
	#statuses = new CachedResource<BranchShutdownStatus[]>({
		key: ['shutdown'],
		read: readShutdownStatuses,
		label: 'fetch shutdown status',
		fallbackMessage: 'Failed to fetch shutdown status'
	});

	branchStatuses = $derived(this.#statuses.current ?? NO_STATUSES);
	loading = $derived(this.#statuses.loading);
	error = $derived(this.#statuses.error);
	lastUpdated = $derived(this.#statuses.lastUpdated);

	// Derived: is any branch shut down?
	isAnyShutdown = $derived(this.branchStatuses.some((b) => b.isShutdown));

	// Derived: branches currently shut down
	branchesInShutdown = $derived(this.branchStatuses.filter((b) => b.isShutdown));

	// Derived: shut-down branch names (for display)
	branchNamesInShutdown = $derived(this.branchesInShutdown.map((b) => b.symbol).join(', '));

	/**
	 * Fetch shutdownTime for all branches
	 */
	fetchShutdownStatus(): Promise<void> {
		return this.#statuses.fetch();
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
	 * Start auto-refresh of shutdown status, once a block by default (the
	 * reference frontend's poll interval too)
	 */
	startAutoRefresh(intervalMs = BLOCK_TIME_MS): () => void {
		return this.#statuses.start(intervalMs);
	}
}

export const shutdown = new ShutdownStore();
