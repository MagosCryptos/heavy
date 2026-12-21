// Client-side protocol-bound validation for trove positions.
//
// These gate the Submit button before a transaction is sent, so an invalid
// input fails in the UI instead of reverting on-chain and wasting gas. Bounds
// mirror the protocol (Constants.sol): MIN_DEBT = 2000 BOLD, annual interest
// rate in [0.5%, 250%]. Those two are judged on the exact amounts, as the
// chain does: a form can be asked for exactly the limit (Max on a repayment
// leaves 2,000 BOLD), and a float of that can land a hair to the wrong side.
// The rest work in human units (BOLD, USD), as the previews do.

import type { LoanStatus } from '#lib/types/index.js';
import { getMinCollateralRatio } from '#lib/internals/protocol/rules.js';

/** Minimum debt an open trove must carry, in BOLD (Constants.sol MIN_DEBT). */
export const MIN_DEBT_BOLD = 2000;
/** The same, in wei */
export const MIN_DEBT = BigInt(MIN_DEBT_BOLD) * 10n ** 18n;

/** Annual interest rate bounds, 1e18 fractions (Constants.sol MIN/MAX_ANNUAL_INTEREST_RATE): 0.5% and 250% */
export const MIN_INTEREST_RATE = 5n * 10n ** 15n;
export const MAX_INTEREST_RATE = 250n * 10n ** 16n;

/** Whether the protocol takes this annual interest rate (a 1e18 fraction): 0.5% to 250% */
export function isValidInterestRate(rate: bigint): boolean {
	return rate >= MIN_INTEREST_RATE && rate <= MAX_INTEREST_RATE;
}

/** An open trove's debt (wei) must be at least MIN_DEBT (2000 BOLD). */
export function meetsMinDebt(debt: bigint): boolean {
	return debt >= MIN_DEBT;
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

/** Why a batched position below MCR + BCR can't be submitted */
export function batchCollateralRatioMessage(branchId: number): string {
	const percent = Math.round(getMinCollateralRatio(branchId, true) * 100);
	return `Loans in a batch need a collateral ratio of at least ${percent}%.`;
}

/**
 * Check if a loan is at-risk and requires user acknowledgment
 */
export function requiresRiskAcknowledgment(status: LoanStatus): boolean {
	return status === 'at-risk';
}

/**
 * Past the liquidation threshold: the position would be liquidated at once,
 * so a form refuses it rather than asking for an acknowledgment.
 */
export function isPastLiquidation(status: LoanStatus): boolean {
	return status === 'liquidatable' || status === 'underwater';
}

/**
 * Whether the position's risk lets a form submit: an at-risk one needs the
 * user's acknowledgment, and one past liquidation is refused outright.
 */
export function riskAllowsSubmit(status: LoanStatus, acknowledged: boolean): boolean {
	return !isPastLiquidation(status) && (!requiresRiskAcknowledgment(status) || acknowledged);
}

/**
 * The most collateral that can leave a trove: what keeps it at its minimum
 * collateral ratio (MCR, plus BCR in a batch), with 0.1% to spare for a price
 * that moves before the withdrawal lands, after the repayment typed beside it.
 * The whole deposit is withdrawable only when no debt is left. Null when
 * nothing can leave. Wei throughout: `price` is the oracle's, 1e18-scaled.
 */
export function maxCollateralRemoval(trove: {
	deposit: bigint;
	/** The debt left once the repayment typed beside the withdrawal lands */
	remainingDebt: bigint;
	price: bigint;
	branchId: number;
	inBatch: boolean;
}): bigint | null {
	const { deposit, remainingDebt, price, branchId, inBatch } = trove;
	if (remainingDebt <= 0n) return deposit;
	const ratioMilli = BigInt(Math.round(getMinCollateralRatio(branchId, inBatch) * 1000));
	const scale = 1_000n * 1_000n * price;
	const required = (remainingDebt * ratioMilli * 1_001n * 10n ** 18n + scale - 1n) / scale;
	return deposit > required ? deposit - required : null;
}
