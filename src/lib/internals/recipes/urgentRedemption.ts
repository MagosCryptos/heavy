// Urgent (shutdown-branch) redemption recipe
//
// Redeems BOLD against selected troves of a shutdown branch via the branch
// TroveManager, at face value plus a 2% collateral bonus and no fee. The
// minCollateral floor derived from the preview the user accepted is the
// slippage protection.

import { getBranchContract } from '#lib/internals/web3/index.js';
import { sendChecked } from './write.js';
import { defineRecipe } from './defineRecipe.js';
import type { UrgentRedemptionRequest } from './types.js';
import type { Web3FlowStepOptions } from '#lib/web3state/index.js';

/**
 * Build steps for an urgent redemption
 */
export async function getUrgentRedemptionSteps(
	request: UrgentRedemptionRequest
): Promise<Web3FlowStepOptions[]> {
	// Refuse before any transaction is sent
	if (request.troveIds.length === 0) {
		throw new Error('No troves selected for redemption.');
	}
	if (request.boldAmount === 0n) {
		throw new Error('Nothing to redeem.');
	}
	// Without the floor the transaction would have no slippage protection
	if (request.minCollateral === 0n) {
		throw new Error('Redemption preview unavailable. Please try again.');
	}

	// No approval: the TroveManager burns the BOLD from the caller
	// (TroveManager.sol:931), which needs no allowance
	const steps: Web3FlowStepOptions[] = [];
	const troveManager = getBranchContract(request.branchId, 'TroveManager');

	steps.push({
		id: 'urgentRedemption',
		label: 'Redeem from shutdown branch',
		// The floor is the preview's
		drops: ['quotes'],
		send: () =>
			sendChecked({
				...troveManager,
				account: request.account,
				functionName: 'urgentRedemption',
				args: [request.boldAmount, request.troveIds, request.minCollateral]
			})
	});

	return steps;
}

/**
 * The recipe for an urgent redemption
 */
export const urgentRedemptionRecipe = defineRecipe<UrgentRedemptionRequest>({
	title: 'Shutdown Redemption',
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getUrgentRedemptionSteps,
	getSuccessMessage: () => 'Successfully redeemed BOLD with the 2% shutdown bonus',
	getBackLink: () => ({ path: 'redeem/shutdown/', label: 'Back to Shutdown Redemption' })
});
