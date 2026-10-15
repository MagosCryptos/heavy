// Urgent (shutdown-branch) redemption flow
//
// Redeems BOLD against selected troves of a shutdown branch via the branch
// TroveManager, at face value plus a 2% collateral bonus and no fee. The
// minCollateral floor derived from the preview the user accepted is the
// slippage protection.

import { getBranchContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import type { UrgentRedemptionRequest, TxStepDefinition, TxFlowLink } from '../types';

/**
 * Build steps for an urgent redemption
 */
export async function getUrgentRedemptionSteps(
	request: UrgentRedemptionRequest
): Promise<TxStepDefinition[]> {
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
	const steps: TxStepDefinition[] = [];
	const troveManager = getBranchContract(request.branchId, 'TroveManager');

	steps.push({
		id: 'urgentRedemption',
		label: 'Redeem from shutdown branch',
		// The floor is the preview's
		quoteBound: true,
		execute: async () => {
			return sendChecked({
				...troveManager,
				// Pinned: see assertExecutionContext in context.svelte.ts
				chainId: CHAIN_CONFIG.id,
				account: request.account,
				functionName: 'urgentRedemption',
				args: [request.boldAmount, request.troveIds, request.minCollateral]
			});
		}
	});

	return steps;
}

/**
 * Get flow definition for an urgent redemption
 */
export function getUrgentRedemptionFlowDefinition(request: UrgentRedemptionRequest) {
	return {
		title: 'Shutdown Redemption',
		getSteps: () => getUrgentRedemptionSteps(request),
		getSuccessMessage: () => 'Successfully redeemed BOLD with the 2% shutdown bonus',
		getBackLink: (): TxFlowLink => ({
			path: 'redeem/shutdown/',
			label: 'Back to Shutdown Redemption'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
