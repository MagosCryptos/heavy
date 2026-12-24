// Claim collateral surplus recipe - claim collateral from liquidated trove

import { getBranchContract } from '#lib/internals/web3/index.js';
import { payoutSymbol } from '#lib/internals/web3/env.js';
import { defineRecipe } from './defineRecipe.js';
import type { ClaimCollateralSurplusRequest } from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';

/**
 * Build steps for claiming collateral surplus
 */
export async function getClaimCollateralSurplusSteps(
	request: ClaimCollateralSurplusRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];

	// Single step: claim collateral
	steps.push({
		id: 'claimCollateralSurplus',
		label: 'Claim Collateral',
		send: (writeContract) => executeClaimCollateralSurplus(writeContract, request)
	});

	return steps;
}

/**
 * Execute the claim collateral surplus transaction
 */
async function executeClaimCollateralSurplus(
	writeContract: WriteContract,
	request: ClaimCollateralSurplusRequest
): Promise<WalletAnswer> {
	// CollSurplusPool.claimColl is gated to BorrowerOperations (a direct EOA call
	// reverts). Users claim through BorrowerOperations.claimCollateral(), which
	// forwards to the pool using msg.sender as the claimant.
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');

	return writeContract({
		...borrowerOps,
		account: request.account,
		functionName: 'claimCollateral',
		args: []
	});
}

/**
 * The recipe for claiming collateral surplus
 */
export const claimCollateralSurplusRecipe = defineRecipe<ClaimCollateralSurplusRequest>({
	title: 'Claim Collateral Surplus',
	invalidates: ['balances', 'loans'],
	getSteps: getClaimCollateralSurplusSteps,
	getSuccessMessage: (request) =>
		`Successfully claimed your ${payoutSymbol(request.branchId)} surplus`,
	// Claimed from the account page; the loan it came from is closed
	getBackLink: () => ({ path: 'account/', label: 'Back to Account' }),
	getSuccessLink: () => ({ path: 'account/', label: 'View Account' })
});
