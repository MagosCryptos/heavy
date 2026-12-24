// Earn Deposit (Stability Pool deposit) recipe

import { getBranchContract } from '#lib/internals/web3/index.js';
import { getBranch } from '#lib/internals/web3/env.js';
import { defineRecipe } from './defineRecipe.js';
import { earnLink } from './links.js';
import type { EarnDepositRequest } from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';

/**
 * Build steps for depositing to stability pool
 */
export async function getEarnDepositSteps(
	request: EarnDepositRequest
): Promise<Web3FlowStepOptions[]> {
	// No approval: provideToSP moves the BOLD with boldToken.sendToPool, which
	// only the pool may call and which checks no allowance (StabilityPool.sol
	// :254, BoldToken.sol:78)
	const steps: Web3FlowStepOptions[] = [];

	// Deposit step
	steps.push({
		id: 'deposit',
		label: 'Deposit to Stability Pool',
		send: (writeContract) => executeDeposit(writeContract, request)
	});

	return steps;
}

/**
 * Execute the stability pool deposit
 */
async function executeDeposit(
	writeContract: WriteContract,
	request: EarnDepositRequest
): Promise<WalletAnswer> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	return writeContract({
		...stabilityPool,
		account: request.account,
		functionName: 'provideToSP',
		args: [request.amount, false] // doClaim = false (don't claim rewards yet)
	});
}

/**
 * The recipe for earn deposit
 */
export const earnDepositRecipe = defineRecipe<EarnDepositRequest>({
	title: 'Deposit to Stability Pool',
	invalidates: ['balances', 'earn', 'branches'],
	getSteps: getEarnDepositSteps,
	getSuccessMessage: (request) =>
		`Successfully deposited BOLD to ${getBranch(request.branchId).symbol} Stability Pool`,
	getBackLink: earnLink
});
