// Hint helpers for sorted trove insertion
// These helpers find the correct position in the sorted trove list

import { readContract } from '@wagmi/core';
import type { BranchId } from '#lib/types/index.js';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, getProtocolContract } from '#lib/web3/index.js';
import { getBatchInterestRate } from '#lib/troves/troveData.js';

/**
 * Get hints for trove operations (open, adjust interest rate)
 * Hints help find the correct position in the sorted trove list
 */
export async function getTroveOperationHints(
	branchId: BranchId,
	interestRate: bigint
): Promise<{ upperHint: bigint; lowerHint: bigint }> {
	// Get the number of troves in the sorted list
	const numTroves = await readContract(wagmiConfig, {
		...getBranchContract(branchId, 'SortedTroves'),
		functionName: 'getSize'
	});

	// Get approximate hint using HintHelpers contract
	// (10 * sqrt(troves)) gives a hint close to the right position
	const numTrials = 10n * BigInt(Math.ceil(Math.sqrt(Number(numTroves))));

	const [approxHint] = await readContract(wagmiConfig, {
		...getProtocolContract('HintHelpers'),
		functionName: 'getApproxHint',
		args: [
			BigInt(branchId),
			interestRate,
			numTrials,
			42n // random seed
		]
	});

	// Find exact insert position using approximate hint
	const [upperHint, lowerHint] = await readContract(wagmiConfig, {
		...getBranchContract(branchId, 'SortedTroves'),
		functionName: 'findInsertPosition',
		args: [interestRate, approxHint, approxHint]
	});

	return { upperHint, lowerHint };
}

/**
 * Hints for opening a trove. One that joins a batch is inserted at the batch's
 * own rate (BorrowerOperations passes `batch.annualInterestRate`), whatever
 * rate the form holds, so the hints are looked up at that one.
 */
export async function getOpenTroveHints(
	branchId: BranchId,
	interestRate: bigint,
	batchManager?: Address
): Promise<{ upperHint: bigint; lowerHint: bigint }> {
	const rate = batchManager ? await getBatchInterestRate(branchId, batchManager) : interestRate;
	return getTroveOperationHints(branchId, rate);
}
