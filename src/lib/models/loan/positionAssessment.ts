// How a position on screen reads: its LTV, liquidation price, risk and status,
// and what the branch's collateral ratio lets it do. The loan forms (borrow,
// multiply, and the loan pages that change collateral, debt or leverage) each
// worked these out from the rules themselves; they share this instead. Plain
// functions, called inside a `$derived`, so what they read from the state objects is
// tracked.

import type { BranchId } from '#lib/types/index.js';
import { safetyMode } from '#lib/state/index.js';
import {
	ccrRestriction,
	getBranchMCR,
	getLiquidationPrice,
	getLoanDetails,
	getLtv,
	getPositionRisk,
	toRiskBadgeLevel
} from '#lib/internals/protocol/rules.js';

/**
 * The position `collateral` of the branch's collateral against `debt` BOLD, at
 * `price`. `collateral` is null while none is entered: nothing is judged then,
 * where a deposit of 0 against debt is liquidatable, not "low".
 */
export function assessPosition(position: {
	branchId: number;
	collateral: number | null;
	debt: number;
	price: number | null;
}) {
	const { branchId, collateral, debt, price } = position;
	const mcr = getBranchMCR(branchId);
	const ltv = collateral !== null && price !== null ? getLtv(collateral, debt, price) : null;
	const risk = collateral !== null ? getPositionRisk(collateral, debt, price, branchId) : null;
	return {
		/** In percent; null without a price, or with no collateral */
		ltv: ltv === null ? null : ltv * 100,
		/** null without collateral and debt: shown as —, not as a price of $0.00 */
		liquidationPrice: collateral === null ? null : getLiquidationPrice(collateral, debt, mcr),
		/** The one scale every page shows; null while there is no price, or nothing entered */
		riskLevel: risk === null ? null : toRiskBadgeLevel(risk),
		/** healthy / at-risk / liquidatable / underwater: what the acknowledgment gate reads */
		status: getLoanDetails({
			deposit: collateral,
			debt: debt || null,
			minCollRatio: mcr,
			collPrice: price
		}).status
	};
}

/**
 * Why BorrowerOperations would refuse the operation for the branch's collateral
 * ratio (`ccrRestriction`), judged against the totals the safety-mode state object
 * last read; null when it wouldn't, or while they are unknown.
 */
export function ccrRestrictionFor(
	operation: Parameters<typeof ccrRestriction>[0],
	branchId: BranchId,
	change: Parameters<typeof ccrRestriction>[2],
	options?: Parameters<typeof ccrRestriction>[3]
): ReturnType<typeof ccrRestriction> {
	return ccrRestriction(operation, safetyMode.getBranchTotals(branchId), change, options);
}

/** The most a branch lends against its collateral, as the picker and the dashboard say it: 100 / MCR */
export function maxLtvLabel(branchId: number): string {
	return `${(100 / getBranchMCR(branchId)).toFixed(1)}%`;
}
