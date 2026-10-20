// Client-side protocol-bound validation for trove positions.
//
// These gate the Submit button before a transaction is sent, so an invalid
// input fails in the UI instead of reverting on-chain and wasting gas. Bounds
// mirror the protocol (Constants.sol): MIN_DEBT = 2000 BOLD, annual interest
// rate in [0.5%, 250%]. All helpers work in human units (BOLD, USD, percent) —
// the representation the route pages use.

import { getMinCollateralRatio } from '#lib/internals/protocol/rules.js';

/** Minimum debt an open trove must carry, in BOLD (Constants.sol MIN_DEBT). */
export const MIN_DEBT_BOLD = 2000;

/** Annual interest rate bounds, in percent (Constants.sol MIN/MAX_ANNUAL_INTEREST_RATE). */
export const MIN_INTEREST_RATE_PCT = 0.5;
export const MAX_INTEREST_RATE_PCT = 250;

/** Annual interest rate (percent) is within the protocol's [0.5%, 250%] range. */
export function isValidInterestRate(ratePct: number): boolean {
	return (
		Number.isFinite(ratePct) && ratePct >= MIN_INTEREST_RATE_PCT && ratePct <= MAX_INTEREST_RATE_PCT
	);
}

/** An open trove's debt must be at least MIN_DEBT (2000 BOLD). */
export function meetsMinDebt(debtBold: number): boolean {
	return Number.isFinite(debtBold) && debtBold >= MIN_DEBT_BOLD;
}

/**
 * The resulting position sits at or above the lowest collateral ratio the
 * protocol lets it reach: collateralValueUsd / debtBold >= MCR, or MCR + BCR
 * for a trove in a batch. A position with no debt is trivially safe;
 * non-positive collateral against debt is not.
 */
export function meetsMinCollateralRatio(
	collValueUsd: number,
	debtBold: number,
	branchId: number,
	inBatch = false
): boolean {
	if (debtBold <= 0) return true;
	if (!(collValueUsd > 0)) return false;
	return collValueUsd / debtBold >= getMinCollateralRatio(branchId, inBatch);
}

/**
 * A position in or joining a batch, left under MCR + BCR by the debt and
 * collateral it is about to have. Without a collateral value (no price) it
 * isn't judged; the transaction's simulation still catches it.
 */
export function isBelowBatchFloor(
	inBatch: boolean,
	collValueUsd: number | null,
	debtBold: number,
	branchId: number
): boolean {
	return (
		inBatch &&
		collValueUsd !== null &&
		!meetsMinCollateralRatio(collValueUsd, debtBold, branchId, true)
	);
}
