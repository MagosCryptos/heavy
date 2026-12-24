// Batch delegation recipes (join, leave, switch batch managers)

import { getBranch } from '#lib/internals/web3/env.js';
import { getBranchContract } from '#lib/internals/web3/index.js';
import { getTroveOperationHints } from '#lib/internals/troves/hints.js';
import {
	predictJoinBatchUpfrontFee,
	predictRemoveFromBatchUpfrontFee
} from '#lib/internals/troves/fees.js';
import { getBatchInterestRate } from '#lib/internals/troves/troveData.js';
import { defineRecipe } from './defineRecipe.js';
import type {
	SetBatchManagerRequest,
	SwitchBatchManagerRequest,
	RemoveFromBatchRequest
} from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';
import { loanLink } from './links.js';
import { rateChangeFeeCap } from './rateChangeFee.js';

// ============================================
// Set Batch Manager Recipe (Join a batch)
// ============================================

/**
 * Build steps for joining a batch manager
 */
export async function getSetBatchManagerSteps(
	request: SetBatchManagerRequest
): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'setBatchManager',
			label: 'Set Interest Rate Delegate',
			send: async (writeContract) => executeSetBatchManager(writeContract, request)
		}
	];
}

/**
 * Execute set batch manager transaction
 */
async function executeSetBatchManager(
	writeContract: WriteContract,
	request: SetBatchManagerRequest
): Promise<WalletAnswer> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveId = BigInt(request.troveId);

	// The trove is inserted at the batch's current rate. Hints for the
	// bottom of the batch's range point the insertion at the wrong place,
	// which costs gas walking the list.
	const batchRate = await getBatchInterestRate(request.branchId, request.batchManager);
	const { upperHint, lowerHint } = await getTroveOperationHints(request.branchId, batchRate);

	// Joining a batch always charges the upfront fee, whenever the trove's rate
	// last changed. The batch's rate limits and change period are registration
	// parameters of the batch itself, not arguments to setInterestBatchManager.
	const predictedFee = await predictJoinBatchUpfrontFee(
		request.branchId,
		troveId,
		request.batchManager
	);

	return writeContract({
		...borrowerOps,
		account: request.account,
		functionName: 'setInterestBatchManager',
		args: [
			troveId,
			request.batchManager,
			upperHint,
			lowerHint,
			rateChangeFeeCap(predictedFee, request.shownFee)
		]
	});
}

/**
 * The recipe for setting batch manager
 */
export const setBatchManagerRecipe = defineRecipe<SetBatchManagerRequest>({
	title: 'Set Interest Rate Delegate',
	ownTrove: true,
	invalidates: ['loans', 'branches'],
	getSteps: getSetBatchManagerSteps,
	getSuccessMessage: (request) =>
		`Successfully delegated interest rate management for ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/rate/', request, 'Back to Position'),
	getSuccessLink: (request) => loanLink('loan/', request, 'View Position')
});

// ============================================
// Switch Batch Manager Recipe (already in a batch)
// ============================================

/**
 * Build steps for switching to a different batch manager.
 * setInterestBatchManager reverts for troves already in a batch —
 * switching must go through switchBatchManager.
 */
export async function getSwitchBatchManagerSteps(
	request: SwitchBatchManagerRequest
): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'switchBatchManager',
			label: 'Switch Interest Rate Delegate',
			send: async (writeContract) => executeSwitchBatchManager(writeContract, request)
		}
	];
}

/**
 * Execute switch batch manager transaction
 */
async function executeSwitchBatchManager(
	writeContract: WriteContract,
	request: SwitchBatchManagerRequest
): Promise<WalletAnswer> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveId = BigInt(request.troveId);

	// Hints for the trove's current position (old batch rate) and its
	// insert position in the new batch. A switch leaves the old batch at its
	// own rate, which is free, then joins the new one, which always charges
	// the join fee.
	const [removeHints, addHints, predictedFee] = await Promise.all([
		getTroveOperationHints(request.branchId, request.currentInterestRate),
		getTroveOperationHints(request.branchId, request.newInterestRate),
		predictJoinBatchUpfrontFee(request.branchId, troveId, request.newBatchManager)
	]);

	return writeContract({
		...borrowerOps,
		account: request.account,
		functionName: 'switchBatchManager',
		args: [
			troveId,
			removeHints.upperHint,
			removeHints.lowerHint,
			request.newBatchManager,
			addHints.upperHint,
			addHints.lowerHint,
			rateChangeFeeCap(predictedFee, request.shownFee)
		]
	});
}

/**
 * The recipe for switching batch manager
 */
export const switchBatchManagerRecipe = defineRecipe<SwitchBatchManagerRequest>({
	title: 'Switch Interest Rate Delegate',
	ownTrove: true,
	invalidates: ['loans', 'branches'],
	getSteps: getSwitchBatchManagerSteps,
	getSuccessMessage: (request) =>
		`Successfully switched interest rate delegate for ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/rate/', request, 'Back to Position'),
	getSuccessLink: (request) => loanLink('loan/', request, 'View Position')
});

// ============================================
// Remove From Batch Recipe (Leave a batch)
// ============================================

/**
 * Build steps for leaving a batch manager
 */
export async function getRemoveFromBatchSteps(
	request: RemoveFromBatchRequest
): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'removeFromBatch',
			label: 'Remove Interest Rate Delegate',
			send: async (writeContract) => executeRemoveFromBatch(writeContract, request)
		}
	];
}

/**
 * Execute remove from batch transaction
 */
async function executeRemoveFromBatch(
	writeContract: WriteContract,
	request: RemoveFromBatchRequest
): Promise<WalletAnswer> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveId = BigInt(request.troveId);

	// Get hints for the new interest rate
	const { upperHint, lowerHint } = await getTroveOperationHints(
		request.branchId,
		request.newInterestRate
	);

	// Leaving a batch at another rate than the batch's is charged an upfront
	// fee while the cooldown runs
	const predictedFee = await predictRemoveFromBatchUpfrontFee(
		request.branchId,
		troveId,
		request.newInterestRate
	);

	return writeContract({
		...borrowerOps,
		account: request.account,
		functionName: 'removeFromBatch',
		args: [
			troveId,
			request.newInterestRate,
			upperHint,
			lowerHint,
			rateChangeFeeCap(predictedFee, request.shownFee)
		]
	});
}

/**
 * The recipe for removing from batch
 */
export const removeFromBatchRecipe = defineRecipe<RemoveFromBatchRequest>({
	title: 'Remove Interest Rate Delegate',
	ownTrove: true,
	invalidates: ['loans', 'branches'],
	getSteps: getRemoveFromBatchSteps,
	getSuccessMessage: (request) =>
		`Successfully removed delegate for ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/rate/', request, 'Back to Position'),
	getSuccessLink: (request) => loanLink('loan/', request, 'View Position')
});
