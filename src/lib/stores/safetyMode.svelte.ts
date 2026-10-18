// Safety mode detection store
// Monitors branch TCR vs CCR to detect recovery mode conditions

import { untrack } from 'svelte';
import { readContracts } from '@wagmi/core';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, BRANCHES } from '#lib/web3/index.js';
import { prices } from './prices.svelte.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { poll } from '#lib/utils/poll.js';
import { getTcr, isBelowCcr, type BranchTotals } from '#lib/utils/ccr.js';

export interface BranchSafetyStatus {
	branchId: BranchId;
	symbol: CollateralSymbol;
	tcr: number; // Total Collateral Ratio as decimal (e.g., 1.5 for 150%)
	ccr: number; // Critical Collateral Ratio
	isBelowCcr: boolean;
	/** The raw figures the ratios came from, for projecting a change (utils/ccr.ts) */
	totals: BranchTotals;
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
			// TroveManager has no public getTCR(); the protocol only exposes the
			// internal _getTCR(price). Compute TCR client-side the same way the
			// on-chain LiquityMath._computeCR and the reference frontend do:
			// TCR = totalColl * price / totalDebt. Emit 3 reads per branch,
			// flattened into one multicall.
			const contracts = BRANCHES.flatMap((branch) => {
				const troveManager = getBranchContract(branch.id, 'TroveManager');
				return [
					{ ...troveManager, functionName: 'getEntireBranchColl' as const, args: [] as const },
					{ ...troveManager, functionName: 'getEntireBranchDebt' as const, args: [] as const },
					{ ...troveManager, functionName: 'CCR' as const, args: [] as const }
				];
			});

			const results = await readContracts(wagmiConfig, {
				allowFailure: true,
				contracts
			});

			const previous = this.branchStatuses;
			const statuses: BranchSafetyStatus[] = [];

			for (let i = 0; i < BRANCHES.length; i++) {
				const branch = BRANCHES[i];
				const base = i * 3;
				const collResult = results[base];
				const debtResult = results[base + 1];
				const ccrResult = results[base + 2];
				const collPriceRaw = prices.getRawPrice(branch.symbol);

				if (
					collResult.status === 'success' &&
					collResult.result !== undefined &&
					debtResult.status === 'success' &&
					debtResult.result !== undefined &&
					ccrResult.status === 'success' &&
					ccrResult.result !== undefined &&
					collPriceRaw !== undefined
				) {
					const totals: BranchTotals = {
						totalColl: collResult.result as bigint,
						totalDebt: debtResult.result as bigint,
						price: collPriceRaw,
						ccr: ccrResult.result as bigint
					};
					const tcr = getTcr(totals);

					statuses.push({
						branchId: branch.id,
						symbol: branch.symbol,
						// Zero debt => infinite ratio
						tcr: totals.totalDebt === 0n ? Infinity : Number(tcr) / 1e18,
						ccr: Number(totals.ccr) / 1e18,
						// Compared in bigint, so a TCR at CCR isn't judged by float rounding
						isBelowCcr: isBelowCcr(totals),
						totals
					});
				} else {
					// Per-branch failure (any read failed, or no price yet): preserve
					// the last known status so a branch already in safety mode can't
					// silently flip back on a transient RPC blip (fail closed).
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

	/** The branch's last read totals, or null before the first good read */
	getBranchTotals(branchId: BranchId): BranchTotals | null {
		return this.getBranchStatus(branchId)?.totals ?? null;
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

		// Set up interval, paused while the tab is hidden
		const stopPolling = poll(() => {
			this.fetchSafetyStatus();
		}, intervalMs);

		// A branch without a price is skipped, and prices usually land after
		// the first fetch here, which left the banner off for up to a whole
		// interval. Check again as soon as a branch first gets a price.
		const pricedBranches = () =>
			BRANCHES.filter((branch) => prices.getRawPrice(branch.symbol) !== undefined).length;
		let priced = untrack(pricedBranches);
		const stopWatching = $effect.root(() => {
			$effect(() => {
				const count = pricedBranches();
				if (count > priced) untrack(() => this.fetchSafetyStatus());
				priced = count;
			});
		});

		// Return cleanup function
		return () => {
			stopPolling();
			stopWatching();
		};
	}
}

export const safetyMode = new SafetyModeStore();
