// Earn Deposit (Stability Pool deposit) flow

import { getBranchContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import type { EarnDepositRequest, TxStepDefinition, TxFlowLink } from '../types';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * Build steps for depositing to stability pool
 */
export async function getEarnDepositSteps(
	request: EarnDepositRequest
): Promise<TxStepDefinition[]> {
	// No approval: provideToSP moves the BOLD with boldToken.sendToPool, which
	// only the pool may call and which checks no allowance (StabilityPool.sol
	// :254, BoldToken.sol:78)
	const steps: TxStepDefinition[] = [];

	// Deposit step
	steps.push({
		id: 'deposit',
		label: 'Deposit to Stability Pool',
		execute: async () => {
			return executeDeposit(request);
		}
	});

	return steps;
}

/**
 * Execute the stability pool deposit
 */
async function executeDeposit(request: EarnDepositRequest): Promise<`0x${string}`> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	return sendChecked({
		...stabilityPool,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'provideToSP',
		args: [request.amount, false] // doClaim = false (don't claim rewards yet)
	});
}

/**
 * Get flow definition for earn deposit
 */
export function getEarnDepositFlowDefinition(request: EarnDepositRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Pool';

	return {
		title: 'Deposit to Stability Pool',
		getSteps: () => getEarnDepositSteps(request),
		getSuccessMessage: () => `Successfully deposited BOLD to ${collSymbol} Stability Pool`,
		getBackLink: (): TxFlowLink => ({
			path: `earn/${collSymbol.toLowerCase()}/`,
			label: 'Back to Earn'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
