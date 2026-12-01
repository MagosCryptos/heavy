// Adjust Interest Rate recipe

import { getBranchContract } from '#lib/internals/web3/index.js';
import { getBranch } from '#lib/internals/web3/env.js';
import { sendChecked } from './write.js';
import { getTroveOperationHints } from '#lib/internals/troves/hints.js';
import { predictAdjustInterestRateUpfrontFee } from '#lib/internals/troves/fees.js';
import { withFeeHeadroom } from '#lib/internals/protocol/rules.js';
import { defineRecipe } from './defineRecipe.js';
import type { AdjustInterestRateRequest } from './types.js';
import type { Web3FlowStepOptions } from '#lib/web3state/index.js';
import { loanLink } from './links.js';

/**
 * Build steps for adjusting interest rate
 */
export async function getAdjustInterestRateSteps(
	request: AdjustInterestRateRequest
): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'adjustRate',
			label: 'Update Interest Rate',
			send: () => executeAdjustRate(request)
		}
	];
}

/**
 * Execute the interest rate adjustment
 */
async function executeAdjustRate(request: AdjustInterestRateRequest): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveIdBn = BigInt(request.troveId);

	// Get hints for the new interest rate position
	const { upperHint, lowerHint } = await getTroveOperationHints(
		request.branchId,
		request.newInterestRate
	);

	// A rate change made within INTEREST_RATE_ADJ_COOLDOWN (7 days) of the
	// previous one is charged an upfront fee of roughly a week's interest on
	// the entire debt. The form shows the same prediction before the user
	// signs, so cap the transaction just above it rather than passing
	// maxUint256 — an uncapped call would let an unbounded fee through
	// whatever figure the user agreed to.
	const predictedFee = await predictAdjustInterestRateUpfrontFee(
		request.branchId,
		troveIdBn,
		request.newInterestRate
	);

	return sendChecked({
		...borrowerOps,
		account: request.account,
		functionName: 'adjustTroveInterestRate',
		args: [troveIdBn, request.newInterestRate, upperHint, lowerHint, withFeeHeadroom(predictedFee)]
	});
}

/**
 * The recipe for adjusting interest rate
 */
export const adjustInterestRateRecipe = defineRecipe<AdjustInterestRateRequest>({
	title: 'Update Interest Rate',
	ownTrove: true,
	invalidates: ['loans', 'branches'],
	getSteps: getAdjustInterestRateSteps,
	getSuccessMessage: (request) =>
		`Successfully updated interest rate on your ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/rate/', request, 'Back to Rate')
});
