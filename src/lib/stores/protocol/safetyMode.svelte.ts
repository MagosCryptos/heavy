// Safety mode detection store
// Monitors branch TCR vs CCR to detect recovery mode conditions

import { BRANCHES } from '#lib/internals/web3/env.js';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { prices } from './prices.svelte.js';
import { readBranchFigures } from '#lib/internals/troves/branchFigures.js';
import { Web3Value } from '#lib/query/index.js';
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
 * TCR of every branch. A price not read yet is waited for, so the first
 * status judges every branch the prices store can price. A branch whose
 * reads failed, or has no price, keeps the status it had.
 */
async function readSafetyStatuses(
	previous: BranchSafetyStatus[] | null
): Promise<BranchSafetyStatus[]> {
	// TroveManager has no public getTCR(); the protocol only exposes the
	// internal _getTCR(price). Compute TCR client-side the same way the
	// on-chain LiquityMath._computeCR and the reference frontend do:
	// TCR = totalColl * price / totalDebt.
	const [figures, priced] = await Promise.all([readBranchFigures(), prices.loadedPrices()]);

	const statuses: BranchSafetyStatus[] = [];

	for (const branch of BRANCHES) {
		const { coll, debt, ccr } = figures[branch.id];
		const collPriceRaw = priced[branch.symbol];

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

const SAFETY = { key: ['safetyMode'], read: readSafetyStatuses };

class SafetyModeStore {
	// TCR against CCR, read while something shows it (the Safety Mode banner
	// does on every page) and again once a block: it holds back a form's
	// submit. A failed read keeps the last statuses
	#statuses = new Web3Value<BranchSafetyStatus[]>({
		label: 'fetch safety status',
		source: () => SAFETY,
		every: BLOCK_TIME_MS,
		invalidatedBy: 'branches'
	});

	// Getters, not $deriveds: a page that reads one shows the statuses (Web3Value)

	/** Branch safety statuses */
	get branchStatuses(): BranchSafetyStatus[] {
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

	/** Branches currently in safety mode */
	get branchesInSafetyMode(): BranchSafetyStatus[] {
		return this.branchStatuses.filter((b) => b.isBelowCcr);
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
}

export const safetyMode = new SafetyModeStore();
