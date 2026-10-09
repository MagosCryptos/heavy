// Upfront fee prediction utilities
// Uses HintHelpers contract to predict fees before transaction execution

import { readContract } from '@wagmi/core';
import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

/**
 * Predict upfront fee for opening a new trove
 * Returns the fee in BOLD (wei units, 18 decimals)
 */
export async function predictOpenTroveUpfrontFee(
	branchId: BranchId,
	borrowedAmount: bigint,
	interestRate: bigint
): Promise<bigint> {
	const hintHelpers = getProtocolContract('HintHelpers');

	return readContract(wagmiConfig, {
		...hintHelpers,
		functionName: 'predictOpenTroveUpfrontFee',
		args: [BigInt(branchId), borrowedAmount, interestRate]
	});
}

/**
 * Predict upfront fee for opening a new trove and joining a batch
 * Returns the fee in BOLD (wei units, 18 decimals)
 */
export async function predictOpenTroveAndJoinBatchUpfrontFee(
	branchId: BranchId,
	borrowedAmount: bigint,
	batchAddress: Address
): Promise<bigint> {
	const hintHelpers = getProtocolContract('HintHelpers');

	return readContract(wagmiConfig, {
		...hintHelpers,
		functionName: 'predictOpenTroveAndJoinBatchUpfrontFee',
		args: [BigInt(branchId), borrowedAmount, batchAddress]
	});
}

/**
 * Predict the upfront fee for an open, routed to whichever predictor matches
 * how the trove will be opened.
 *
 * Joining a batch is a different calculation, not a cosmetic difference: it
 * also carries the batch manager's accrued management fee. Quoting a
 * delegated open with the plain predictor under-reports what the user pays.
 *
 * @param batchManager - The batch being joined, or null for a self-managed rate
 */
export async function predictOpenUpfrontFeeFor(
	branchId: BranchId,
	borrowedAmount: bigint,
	interestRate: bigint,
	batchManager: Address | null
): Promise<bigint> {
	return batchManager
		? predictOpenTroveAndJoinBatchUpfrontFee(branchId, borrowedAmount, batchManager)
		: predictOpenTroveUpfrontFee(branchId, borrowedAmount, interestRate);
}

/**
 * Predict upfront fee for adjusting an existing trove (debt increase)
 * Returns the fee in BOLD (wei units, 18 decimals)
 */
export async function predictAdjustTroveUpfrontFee(
	branchId: BranchId,
	troveId: bigint,
	debtIncrease: bigint
): Promise<bigint> {
	const hintHelpers = getProtocolContract('HintHelpers');

	return readContract(wagmiConfig, {
		...hintHelpers,
		functionName: 'predictAdjustTroveUpfrontFee',
		args: [BigInt(branchId), troveId, debtIncrease]
	});
}

/**
 * Predict upfront fee for adjusting interest rate
 * Returns the fee in BOLD (wei units, 18 decimals)
 */
export async function predictAdjustInterestRateUpfrontFee(
	branchId: BranchId,
	troveId: bigint,
	newInterestRate: bigint
): Promise<bigint> {
	const hintHelpers = getProtocolContract('HintHelpers');

	return readContract(wagmiConfig, {
		...hintHelpers,
		functionName: 'predictAdjustInterestRateUpfrontFee',
		args: [BigInt(branchId), troveId, newInterestRate]
	});
}

/**
 * Predict upfront fee for joining a batch from an individual trove
 * Returns the fee in BOLD (wei units, 18 decimals)
 */
export async function predictJoinBatchUpfrontFee(
	branchId: BranchId,
	troveId: bigint,
	batchAddress: Address
): Promise<bigint> {
	const hintHelpers = getProtocolContract('HintHelpers');

	return readContract(wagmiConfig, {
		...hintHelpers,
		functionName: 'predictJoinBatchInterestRateUpfrontFee',
		args: [BigInt(branchId), troveId, batchAddress]
	});
}

/**
 * Predict upfront fee for leaving a batch (setting individual rate)
 * Returns the fee in BOLD (wei units, 18 decimals)
 */
export async function predictRemoveFromBatchUpfrontFee(
	branchId: BranchId,
	troveId: bigint,
	newInterestRate: bigint
): Promise<bigint> {
	const hintHelpers = getProtocolContract('HintHelpers');

	return readContract(wagmiConfig, {
		...hintHelpers,
		functionName: 'predictRemoveFromBatchUpfrontFee',
		args: [BigInt(branchId), troveId, newInterestRate]
	});
}

/**
 * Format fee as percentage of debt
 * @param fee - Fee in BOLD (wei)
 * @param debt - Debt in BOLD (wei)
 * @returns Fee as percentage (e.g., 0.5 for 0.5%)
 */
export function formatFeeAsPercentage(fee: bigint, debt: bigint): number {
	if (debt === 0n) return 0;
	return (Number(fee) / Number(debt)) * 100;
}

/**
 * Format fee as human-readable BOLD amount
 * @param fee - Fee in BOLD (wei, 18 decimals)
 * @returns Formatted string (e.g., "12.5 BOLD")
 */
export function formatFeeAmount(fee: bigint): string {
	const amount = Number(fee) / 1e18;
	if (amount >= 1) {
		return `${amount.toFixed(2)} BOLD`;
	}
	return `${amount.toFixed(4)} BOLD`;
}

// ============================================
// Upfront fee cooldown
// ============================================

/**
 * Window after a rate change during which another one is charged an upfront
 * fee (Constants.sol INTEREST_RATE_ADJ_COOLDOWN = 7 days), in seconds.
 */
export const INTEREST_RATE_ADJ_COOLDOWN_SECONDS = 7n * 24n * 60n * 60n;

/**
 * Seconds until a trove may change its interest rate free of the upfront fee,
 * or 0 once the cooldown has elapsed.
 *
 * `lastInterestRateAdjTime` comes from TroveManager.getLatestTroveData; pass
 * null while that read hasn't landed and this returns null rather than
 * guessing that the change is free.
 *
 * @param lastAdjTime - Unix seconds of the last rate adjustment, or null
 * @param nowSeconds - Unix seconds to compare against (defaults to now)
 */
export function secondsUntilRateAdjFree(
	lastAdjTime: bigint | null,
	nowSeconds: bigint = BigInt(Math.floor(Date.now() / 1000))
): bigint | null {
	if (lastAdjTime === null) return null;
	const freeAt = lastAdjTime + INTEREST_RATE_ADJ_COOLDOWN_SECONDS;
	return freeAt > nowSeconds ? freeAt - nowSeconds : 0n;
}

// Headroom over a predicted upfront fee: the fee keeps accruing with the
// branch's average interest rate between prediction and transaction
// inclusion, so the on-chain cap has to sit above the predicted figure or
// the transaction reverts UpfrontFeeTooHigh on an ordinary delay.
const FEE_HEADROOM_NUMERATOR = 110n;
const FEE_HEADROOM_DENOMINATOR = 100n;

/**
 * A predicted upfront fee plus 10% headroom, for use as `maxUpfrontFee`.
 *
 * Preferred over maxUint256 (what the reference frontend passes): the user is
 * shown the predicted fee before signing, so the cap keeps what they actually
 * pay within a bounded distance of that number instead of leaving it open.
 */
export function withFeeHeadroom(predictedFee: bigint): bigint {
	return (predictedFee * FEE_HEADROOM_NUMERATOR) / FEE_HEADROOM_DENOMINATOR;
}
