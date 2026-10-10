// Urgent (shutdown-branch) redemption flow
//
// Redeems BOLD against selected troves of a shutdown branch via the branch
// TroveManager, at face value plus a 2% collateral bonus and no fee. The
// minCollateral floor derived from the preview the user accepted is the
// slippage protection.

import { writeContract } from '@wagmi/core';
import {
	wagmiConfig,
	getProtocolContract,
	getBranchContract,
	CHAIN_CONFIG
} from '#lib/web3/index.js';
import { needsApproval, approveToken } from '../approvals';
import type { UrgentRedemptionRequest, TxStepDefinition, TxFlowLink } from '../types';

/**
 * Build steps for an urgent redemption
 */
export async function getUrgentRedemptionSteps(
	request: UrgentRedemptionRequest
): Promise<TxStepDefinition[]> {
	// Refuse before any transaction (including the approval) is sent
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

	const steps: TxStepDefinition[] = [];
	const troveManager = getBranchContract(request.branchId, 'TroveManager');
	const boldToken = getProtocolContract('BoldToken');

	// The branch TroveManager is the spender (upstream parity; the burn
	// itself needs no allowance, so this is defense-in-depth, not a gate)
	const needsBoldApproval = await needsApproval(
		boldToken.address,
		request.account,
		troveManager.address,
		request.boldAmount
	);

	if (needsBoldApproval) {
		steps.push({
			id: 'approve',
			label: 'Approve BOLD',
			execute: async () => {
				return approveToken(
					request.account,
					boldToken.address,
					troveManager.address,
					request.boldAmount
				);
			}
		});
	}

	steps.push({
		id: 'urgentRedemption',
		label: 'Redeem from shutdown branch',
		execute: async () => {
			return writeContract(wagmiConfig, {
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
