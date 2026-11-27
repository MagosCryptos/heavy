// Safety mode detection store
// Monitors branch TCR vs CCR to detect recovery mode conditions

import { BRANCHES } from '#lib/internals/web3/env.js';
import { untrack } from 'svelte';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { prices } from './prices.svelte.js';
import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { getTcr, isBelowCcr, type BranchTotals } from '#lib/internals/protocol/rules.js';

interface BranchSafetyStatus {
	branchId: BranchId;
	symbol: CollateralSymbol;
	tcr: number; // Total Collateral Ratio as decimal (e.g., 1.5 for 150%)
	ccr: number; // Critical Collateral Ratio
	isBelowCcr: boolean;
	/** The raw figures the ratios came from, for projecting a change (internals/protocol/rules.ts) */
	totals: BranchTotals;
}

/**
 * TCR of every branch. A branch whose reads failed, or has no price yet,
 * keeps the status it had.
 */
async function readSafetyStatuses(
	previous: BranchSafetyStatus[] | null
): Promise<BranchSafetyStatus[]> {
	// TroveManager has no public getTCR(); the protocol only exposes the
	// internal _getTCR(price). Compute TCR client-side the same way the
	// on-chain LiquityMath._computeCR and the reference frontend do:
	// TCR = totalColl * price / totalDebt.
	const figures = await readBranchFigures();

	const statuses: BranchSafetyStatus[] = [];

	for (const branch of BRANCHES) {
		const { coll, debt, ccr } = figures[branch.id];
		const collPriceRaw = prices.getRawPrice(branch.symbol);

		if (coll !== null && debt !== null && ccr !== null && collPriceRaw !== undefined) {
			const totals: BranchTotals = {
				totalColl: coll,
				totalDebt: debt,
				price: collPriceRaw,
				ccr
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
			const prior = previous?.find((b) => b.branchId === branch.id);
			if (prior) statuses.push(prior);
		}
	}

	return statuses;
}

const NO_STATUSES: BranchSafetyStatus[] = [];

class SafetyModeStore {
	// Monitors TCR against CCR; a failed read keeps the last statuses
	#statuses = new CachedResource<BranchSafetyStatus[]>({
		key: ['safetyMode'],
		read: readSafetyStatuses,
		label: 'fetch safety status',
		fallbackMessage: 'Failed to fetch safety status',
		invalidatedBy: 'branches'
	});

	// Branch safety statuses
	branchStatuses = $derived(this.#statuses.current ?? NO_STATUSES);
	loading = $derived(this.#statuses.loading);
	error = $derived(this.#statuses.error);
	lastUpdated = $derived(this.#statuses.lastUpdated);

	// Derived: branches currently in safety mode
	branchesInSafetyMode = $derived(this.branchStatuses.filter((b) => b.isBelowCcr));

	/**
	 * Fetch TCR for all branches and check safety mode status
	 */
	fetchSafetyStatus(): Promise<void> {
		return this.#statuses.fetch();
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

	/** Read the safety status again once a block: it holds back a form's submit */
	startAutoRefresh(): () => void {
		const stopPolling = this.#statuses.start(BLOCK_TIME_MS);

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
