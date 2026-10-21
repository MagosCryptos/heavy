// Client-side protocol-bound validation for trove positions.
//
// These gate the Submit button before a transaction is sent, so an invalid
// input fails in the UI instead of reverting on-chain and wasting gas. Bounds
// mirror the protocol (Constants.sol): MIN_DEBT = 2000 BOLD, annual interest
// rate in [0.5%, 250%]. All helpers work in human units (BOLD, USD, percent) —
// the representation the route pages use.

import type { LoanStatus } from '#lib/types/index.js';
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
