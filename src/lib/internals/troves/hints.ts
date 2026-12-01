// Hint helpers for sorted trove insertion
// These helpers find the correct position in the sorted trove list

import { readContract } from '#lib/web3state/index.js';
import type { BranchId } from '#lib/types/index.js';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, getProtocolContract } from '#lib/internals/web3/index.js';
import { getBatchInterestRate } from './troveData.js';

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

	// Get approximate hint using HintHelpers contract: numTrials = k * sqrt(troves).
	// The protocol's README bounds the call's gas at O(sqrt(troves)) for k >= 10,
	// and HintHelpers.sol suggests 15 for a hint very likely within sqrt(troves)
	// places of the target. This hint is only where findInsertPosition starts
	// walking, and it returns the exact position whatever the hint, so k trades
	// one view call's gas for the other's. On mainnet (2026-10-19, 21 lookups on
	// the three branches) k = 10 and k = 15 gave the same hints, and 15 cost 28%
	// more gas in the two calls together: 10 stays.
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
