// Batch delegation flows (join, leave, switch batch managers)

import { getBranchContract, getBranch, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import { getTroveOperationHints } from '../hints';
import {
	predictJoinBatchUpfrontFee,
	predictRemoveFromBatchUpfrontFee,
	withFeeHeadroom
} from '../fees';
import { assertTroveOwner, getBatchInterestRate } from '#lib/troves/troveData.js';
import type {
	SetBatchManagerRequest,
	SwitchBatchManagerRequest,
	RemoveFromBatchRequest,
	TxStepDefinition,
	TxFlowLink
} from '../types';
import { loanLink } from '../links';

// ============================================
// Set Batch Manager Flow (Join a batch)
// ============================================

/**
 * Build steps for joining a batch manager
 */
export async function getSetBatchManagerSteps(
	request: SetBatchManagerRequest
): Promise<TxStepDefinition[]> {
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);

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

	// The trove is inserted at the batch's current rate. Hints for the
	// bottom of the batch's range point the insertion at the wrong place,
	// which costs gas walking the list.
	const batchRate = await getBatchInterestRate(request.branchId, request.batchManager);
	const { upperHint, lowerHint } = await getTroveOperationHints(request.branchId, batchRate);

	// Joining a batch charges an upfront fee when the trove's rate changed
	// recently — predict it instead of passing 0, which reverts in that case.
	// The batch's rate limits and change period are registration parameters
	// of the batch itself, not arguments to setInterestBatchManager.
	const predictedFee = await predictJoinBatchUpfrontFee(
		request.branchId,
		troveId,
		request.batchManager
	);

	return sendChecked({
		...borrowerOps,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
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
		getSuccessMessage: () =>
			`Successfully delegated interest rate management for ${branch.symbol} position`,
		getBackLink: (): TxFlowLink => loanLink('loan/rate/', request, 'Back to Position'),
		getSuccessLink: (): TxFlowLink => loanLink('loan/', request, 'View Position')
	};
}

// ============================================
// Switch Batch Manager Flow (already in a batch)
// ============================================

/**
 * Build steps for switching to a different batch manager.
 * setInterestBatchManager reverts for troves already in a batch —
 * switching must go through switchBatchManager.
 */
export async function getSwitchBatchManagerSteps(
	request: SwitchBatchManagerRequest
): Promise<TxStepDefinition[]> {
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);

	return [
		{
			id: 'switchBatchManager',
			label: 'Switch Interest Rate Delegate',
			execute: async () => executeSwitchBatchManager(request)
		}
	];
}

/**
 * Execute switch batch manager transaction
 */
async function executeSwitchBatchManager(
	request: SwitchBatchManagerRequest
): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveId = BigInt(request.troveId);

	// Hints for the trove's current position (old batch rate) and its
	// insert position in the new batch. A switch leaves the old batch at its
	// own rate, which is free, then joins the new one, which always charges
	// the join fee: so the join prediction, with the same headroom a plain
	// join gets, caps it.
	const [removeHints, addHints, predictedFee] = await Promise.all([
		getTroveOperationHints(request.branchId, request.currentInterestRate),
		getTroveOperationHints(request.branchId, request.newInterestRate),
		predictJoinBatchUpfrontFee(request.branchId, troveId, request.newBatchManager)
	]);

	return sendChecked({
		...borrowerOps,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'switchBatchManager',
		args: [
			troveId,
			removeHints.upperHint,
			removeHints.lowerHint,
			request.newBatchManager,
			addHints.upperHint,
			addHints.lowerHint,
			withFeeHeadroom(predictedFee)
		]
	});
}

/**
 * Get flow definition for switching batch manager
 */
export function getSwitchBatchManagerFlowDefinition(request: SwitchBatchManagerRequest) {
	const branch = getBranch(request.branchId);

	return {
		title: 'Switch Interest Rate Delegate',
		getSteps: () => getSwitchBatchManagerSteps(request),
		getSuccessMessage: () =>
			`Successfully switched interest rate delegate for ${branch.symbol} position`,
		getBackLink: (): TxFlowLink => loanLink('loan/rate/', request, 'Back to Position'),
		getSuccessLink: (): TxFlowLink => loanLink('loan/', request, 'View Position')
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
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);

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

	return sendChecked({
		...borrowerOps,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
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
		getBackLink: (): TxFlowLink => loanLink('loan/rate/', request, 'Back to Position'),
		getSuccessLink: (): TxFlowLink => loanLink('loan/', request, 'View Position')
	};
}
