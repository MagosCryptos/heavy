// Branch shutdown detection store
// Polls TroveManager.shutdownTime per branch; a nonzero timestamp means the
// branch has been shut down (oracle failure or governance) and only trove
// closing and urgent redemptions remain possible on it

import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '@wagmi/core';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { Web3Value } from '#lib/query/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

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

const SHUTDOWN = { key: ['shutdown'], read: readShutdownStatuses };

class ShutdownStore {
	// TroveManager.shutdownTime of each branch, read while something shows it
	// (the shutdown banner does on every page) and again once a block (the
	// reference frontend's interval too); a failed read keeps the last statuses
	#statuses = new Web3Value<BranchShutdownStatus[]>({
		label: 'fetch shutdown status',
		source: () => SHUTDOWN,
		every: BLOCK_TIME_MS
	});

	// Getters, not $deriveds: a page that reads one shows the statuses (Web3Value)

	get branchStatuses(): BranchShutdownStatus[] {
		return this.#statuses.current ?? NO_STATUSES;
	}

	get loading(): boolean {
		return this.#statuses.loading;
	}

	get error(): Error | null {
		return this.#statuses.error;
	}

	get lastUpdated(): Date | null {
		return this.#statuses.updatedAt;
	}

	/** Is any branch shut down? */
	get isAnyShutdown(): boolean {
		return this.branchStatuses.some((b) => b.isShutdown);
	}

	/** Branches currently shut down */
	get branchesInShutdown(): BranchShutdownStatus[] {
		return this.branchStatuses.filter((b) => b.isShutdown);
	}

	/** Shut-down branch names (for display) */
	get branchNamesInShutdown(): string {
		return this.branchesInShutdown.map((b) => b.symbol).join(', ');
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
}

export const shutdown = new ShutdownStore();
