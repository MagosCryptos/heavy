// Batch delegation flows (join, leave, switch batch managers)

import { writeContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract, getBranch } from '$lib/web3';
import { getTroveOperationHints } from '../hints';
import { predictJoinBatchUpfrontFee, predictRemoveFromBatchUpfrontFee } from '../fees';
import type { SetBatchManagerRequest, RemoveFromBatchRequest, TxStepDefinition } from '../types';

// Headroom over the predicted upfront fee: the fee keeps accruing with the
// average interest rate between prediction and transaction inclusion
const FEE_HEADROOM_NUMERATOR = 110n;
const FEE_HEADROOM_DENOMINATOR = 100n;

function withFeeHeadroom(predictedFee: bigint): bigint {
	return (predictedFee * FEE_HEADROOM_NUMERATOR) / FEE_HEADROOM_DENOMINATOR;
}

// ============================================
// Set Batch Manager Flow (Join a batch)
// ============================================

/**
 * Build steps for joining a batch manager
 */
export async function getSetBatchManagerSteps(
	request: SetBatchManagerRequest
): Promise<TxStepDefinition[]> {
	return [
		{
			id: 'setBatchManager',
			label: 'Set Interest Rate Delegate',
			execute: async () => executeSetBatchManager(request)
		}
	];
}

/**
 * Execute set batch manager transaction
 */
async function executeSetBatchManager(request: SetBatchManagerRequest): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveId = BigInt(request.troveId);

	// Get hints for the batch manager's interest rate
	const { upperHint, lowerHint } = await getTroveOperationHints(
		request.branchId,
		request.minInterestRate // Use min rate for hints
	);

	// Joining a batch charges an upfront fee when the trove's rate changed
	// recently — predict it instead of passing 0, which reverts in that case.
	// The batch's rate limits and change period are registration parameters
	// of the batch itself, not arguments to setInterestBatchManager.
	const predictedFee = await predictJoinBatchUpfrontFee(
		request.branchId,
		troveId,
		request.batchManager
	);

	return writeContract(wagmiConfig, {
		...borrowerOps,
		functionName: 'setInterestBatchManager',
		args: [troveId, request.batchManager, upperHint, lowerHint, withFeeHeadroom(predictedFee)]
	});
}

/**
 * Get flow definition for setting batch manager
 */
export function getSetBatchManagerFlowDefinition(request: SetBatchManagerRequest) {
	const branch = getBranch(request.branchId);

	return {
		title: 'Set Interest Rate Delegate',
		getSteps: () => getSetBatchManagerSteps(request),
		getSuccessMessage: () => `Successfully delegated interest rate management for ${branch.symbol} position`,
		getBackLink: () => ({ path: '/loan', label: 'Back to Position' }),
		getSuccessLink: () => ({ path: '/loan', label: 'View Position' })
	};
}

// ============================================
// Remove From Batch Flow (Leave a batch)
// ============================================

/**
 * Build steps for leaving a batch manager
 */
export async function getRemoveFromBatchSteps(
	request: RemoveFromBatchRequest
): Promise<TxStepDefinition[]> {
	return [
		{
			id: 'removeFromBatch',
			label: 'Remove Interest Rate Delegate',
			execute: async () => executeRemoveFromBatch(request)
		}
	];
}

/**
 * Execute remove from batch transaction
 */
async function executeRemoveFromBatch(request: RemoveFromBatchRequest): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveId = BigInt(request.troveId);

	// Get hints for the new interest rate
	const { upperHint, lowerHint } = await getTroveOperationHints(
		request.branchId,
		request.newInterestRate
	);

	// Leaving a batch with a rate change can charge an upfront fee — predict
	// it instead of passing 0, which reverts in that case
	const predictedFee = await predictRemoveFromBatchUpfrontFee(
		request.branchId,
		troveId,
		request.newInterestRate
	);

	return writeContract(wagmiConfig, {
		...borrowerOps,
		functionName: 'removeFromBatch',
		args: [troveId, request.newInterestRate, upperHint, lowerHint, withFeeHeadroom(predictedFee)]
	});
}

/**
 * Get flow definition for removing from batch
 */
export function getRemoveFromBatchFlowDefinition(request: RemoveFromBatchRequest) {
	const branch = getBranch(request.branchId);

	return {
		title: 'Remove Interest Rate Delegate',
		getSteps: () => getRemoveFromBatchSteps(request),
		getSuccessMessage: () => `Successfully removed delegate for ${branch.symbol} position`,
		getBackLink: () => ({ path: '/loan', label: 'Back to Position' }),
		getSuccessLink: () => ({ path: '/loan', label: 'View Position' })
	};
}
