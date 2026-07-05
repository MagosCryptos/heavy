// Safety mode detection store
// Monitors branch TCR vs CCR to detect recovery mode conditions

import { readContracts } from '@wagmi/core';
import type { BranchId, CollateralSymbol } from '$lib/types';
import { wagmiConfig, getBranchContract, BRANCHES } from '$lib/web3';
import { BRANCH_CCR, isRecoveryMode } from '$lib/utils/risk';
import { createSequenceGuard } from '$lib/utils/sequenceGuard';

export interface BranchSafetyStatus {
	branchId: BranchId;
	symbol: CollateralSymbol;
	tcr: number; // Total Collateral Ratio as decimal (e.g., 1.5 for 150%)
	ccr: number; // Critical Collateral Ratio
	isBelowCcr: boolean;
}

class SafetyModeStore {
	// Branch safety statuses
	branchStatuses = $state<BranchSafetyStatus[]>([]);
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// Latest-wins guard so a slow poll settling after a newer one can't revert
	// a branch's safety-mode status to an older snapshot (flap).
	#guard = createSequenceGuard();

	// Derived: is any branch in safety mode?
	isAnySafetyMode = $derived(this.branchStatuses.some((b) => b.isBelowCcr));

	// Derived: branches currently in safety mode
	branchesInSafetyMode = $derived(this.branchStatuses.filter((b) => b.isBelowCcr));

	// Derived: branch names in safety mode (for display)
	branchNamesInSafetyMode = $derived(this.branchesInSafetyMode.map((b) => b.symbol).join(', '));

	/**
	 * Fetch TCR for all branches and check safety mode status
	 */
	async fetchSafetyStatus(): Promise<void> {
		if (typeof window === 'undefined') return;

		const token = this.#guard.next();
		this.loading = true;
		this.error = null;

		try {
			// Build contract calls to get TCR for each branch
			const contracts = BRANCHES.map((branch) => {
				const troveManager = getBranchContract(branch.id, 'TroveManager');
				return {
					...troveManager,
					functionName: 'getTCR' as const,
					args: [] as const
				};
			});

			const results = await readContracts(wagmiConfig, {
				allowFailure: true,
				contracts
			});

			const previous = this.branchStatuses;
			const statuses: BranchSafetyStatus[] = [];

			for (let i = 0; i < BRANCHES.length; i++) {
				const branch = BRANCHES[i];
				const result = results[i];

				if (result.status === 'success' && result.result !== undefined) {
					// TCR is returned as 18-decimal value (1e18 = 100%)
					const tcrRaw = result.result as bigint;
					const tcr = Number(tcrRaw) / 1e18;
					const ccr = BRANCH_CCR[branch.id] ?? 1.5;

					statuses.push({
						branchId: branch.id,
						symbol: branch.symbol,
						tcr,
						ccr,
						isBelowCcr: isRecoveryMode(tcr, branch.id)
					});
				} else {
					// Per-call failure: preserve the last known status so a
					// branch already in safety mode can't silently flip back on a
					// transient RPC blip (fail closed).
					const prior = previous.find((b) => b.branchId === branch.id);
					if (prior) statuses.push(prior);
				}
			}

			if (!this.#guard.isCurrent(token)) return;
			this.branchStatuses = statuses;
			this.lastUpdated = new Date();
		} catch (e) {
			if (!this.#guard.isCurrent(token)) return;
			this.error = e instanceof Error ? e : new Error('Failed to fetch safety status');
			console.error('Failed to fetch safety status:', e);
		} finally {
			if (this.#guard.isCurrent(token)) this.loading = false;
		}
	}

	/**
	 * Get safety status for a specific branch
	 */
	getBranchStatus(branchId: BranchId): BranchSafetyStatus | undefined {
		return this.branchStatuses.find((b) => b.branchId === branchId);
	}

	/**
	 * Check if a specific branch is in safety mode
	 */
	isBranchInSafetyMode(branchId: BranchId): boolean {
		const status = this.getBranchStatus(branchId);
		return status?.isBelowCcr ?? false;
	}

	/**
	 * Start auto-refresh of safety status
	 */
	startAutoRefresh(intervalMs = 30000): () => void {
		// Fetch immediately
		this.fetchSafetyStatus();

		// Set up interval
		const interval = setInterval(() => {
			this.fetchSafetyStatus();
		}, intervalMs);

		// Return cleanup function
		return () => clearInterval(interval);
	}
}

export const safetyMode = new SafetyModeStore();
