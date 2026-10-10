// Claim collateral surplus flow - claim collateral from liquidated trove

import { readContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import type { ClaimCollateralSurplusRequest, TxStepDefinition, TxFlowLink } from '../types';
import type { BranchId } from '#lib/types/index.js';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * Get the claimable collateral surplus for an account in a specific branch
 */
export async function getCollateralSurplus(
	branchId: BranchId,
	account: `0x${string}`
): Promise<bigint> {
	const collSurplusPool = getBranchContract(branchId, 'CollSurplusPool');

	const surplus = await readContract(wagmiConfig, {
		...collSurplusPool,
		functionName: 'getCollateral',
		args: [account]
	});

	return surplus;
}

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
		execute: async () => {
			return executeClaimCollateralSurplus(request);
		}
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
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'claimCollateral',
		args: []
	});
}

/**
 * Get flow definition for claiming collateral surplus
 */
export function getClaimCollateralSurplusFlowDefinition(request: ClaimCollateralSurplusRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';

	return {
		title: 'Claim Collateral Surplus',
		getSteps: () => getClaimCollateralSurplusSteps(request),
		getSuccessMessage: () => `Successfully claimed your ${collSymbol} surplus`,
		// Claimed from the account page; the loan it came from is closed
		getBackLink: (): TxFlowLink => ({ path: 'account/', label: 'Back to Account' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'account/', label: 'View Account' })
	};
}
