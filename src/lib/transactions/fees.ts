// Upfront fee prediction utilities
// Uses HintHelpers contract to predict fees before transaction execution

import { readContract } from '@wagmi/core';
import { wagmiConfig, getProtocolContract } from '$lib/web3';
import type { Address, BranchId } from '$lib/types';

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
