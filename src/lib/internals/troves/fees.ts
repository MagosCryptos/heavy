// Upfront fee prediction utilities
// Uses HintHelpers contract to predict fees before transaction execution

import { readContract } from '#lib/web3state/index.js';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';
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
