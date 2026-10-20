// Claim collateral surplus flow - claim collateral from liquidated trove

import { getBranchContract } from '#lib/internals/web3/index.js';
import { getBranch } from '#lib/internals/web3/env.js';
import { sendChecked } from '../write.js';
import { defineFlow } from '../defineFlow.js';
import type { ClaimCollateralSurplusRequest, TxStepDefinition } from '../types.js';

/**
 * Build steps for claiming collateral surplus
 */
export async function getClaimCollateralSurplusSteps(
	request: ClaimCollateralSurplusRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Single step: claim collateral
	steps.push({
		id: 'claimCollateralSurplus',
		label: 'Claim Collateral',
		execute: () => executeClaimCollateralSurplus(request)
	});

	return steps;
}

/**
 * Execute the claim collateral surplus transaction
 */
async function executeClaimCollateralSurplus(
	request: ClaimCollateralSurplusRequest
): Promise<`0x${string}`> {
	// CollSurplusPool.claimColl is gated to BorrowerOperations (a direct EOA call
	// reverts). Users claim through BorrowerOperations.claimCollateral(), which
	// forwards to the pool using msg.sender as the claimant.
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');

	return sendChecked({
		...borrowerOps,
		account: request.account,
		functionName: 'claimCollateral',
		args: []
	});
}

/**
 * The flow for claiming collateral surplus
 */
export const claimCollateralSurplusFlow = defineFlow<ClaimCollateralSurplusRequest>({
	title: 'Claim Collateral Surplus',
	invalidates: ['balances', 'loans'],
	getSteps: getClaimCollateralSurplusSteps,
	getSuccessMessage: (request) =>
		`Successfully claimed your ${getBranch(request.branchId).symbol} surplus`,
	// Claimed from the account page; the loan it came from is closed
	getBackLink: () => ({ path: 'account/', label: 'Back to Account' }),
	getSuccessLink: () => ({ path: 'account/', label: 'View Account' })
});
