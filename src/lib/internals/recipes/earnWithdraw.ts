// Earn Withdraw (Stability Pool withdraw) recipe

import { getBranchContract } from '#lib/internals/web3/index.js';
import { getBranch, payoutSymbol } from '#lib/internals/web3/env.js';
import { defineRecipe } from './defineRecipe.js';
import { earnLink } from './links.js';
import type {
	EarnWithdrawRequest,
	EarnClaimRequest,
	EarnClaimCollRequest,
	EarnCompoundRequest
} from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';

/**
 * Build steps for withdrawing from stability pool
 */
export async function getEarnWithdrawSteps(
	request: EarnWithdrawRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];

	// Single step: withdraw (optionally claiming rewards)
	steps.push({
		id: 'withdraw',
		label: request.claimRewards ? 'Withdraw & Claim Rewards' : 'Withdraw from Stability Pool',
		send: (writeContract) => executeWithdraw(writeContract, request)
	});

	return steps;
}

/**
 * Execute the stability pool withdrawal
 */
async function executeWithdraw(
	writeContract: WriteContract,
	request: EarnWithdrawRequest
): Promise<WalletAnswer> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	return writeContract({
		...stabilityPool,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [request.amount, request.claimRewards]
	});
}

/**
 * The recipe for earn withdraw
 */
export const earnWithdrawRecipe = defineRecipe<EarnWithdrawRequest>({
	title: 'Withdraw from Stability Pool',
	invalidates: ['balances', 'earn', 'branches'],
	getSteps: getEarnWithdrawSteps,
	getSuccessMessage: (request) => {
		return request.claimRewards
			? `Successfully withdrew BOLD and claimed ${payoutSymbol(request.branchId)} rewards`
			: `Successfully withdrew BOLD from ${getBranch(request.branchId).symbol} Stability Pool`;
	},
	getBackLink: earnLink
});

/**
 * Build steps for claiming stability pool rewards only
 */
export async function getEarnClaimSteps(request: EarnClaimRequest): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'claim',
			label: 'Claim Rewards',
			send: (writeContract) => executeClaim(writeContract, request)
		}
	];
}

/**
 * Execute the claim rewards transaction
 */
async function executeClaim(
	writeContract: WriteContract,
	request: EarnClaimRequest
): Promise<WalletAnswer> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	// Withdraw 0 BOLD with claim = true to just claim rewards
	return writeContract({
		...stabilityPool,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [0n, true]
	});
}

/**
 * The recipe for claiming rewards
 */
export const earnClaimRecipe = defineRecipe<EarnClaimRequest>({
	title: 'Claim Stability Pool Rewards',
	invalidates: ['balances', 'earn', 'branches'],
	getSteps: getEarnClaimSteps,
	getSuccessMessage: (request) => `Successfully claimed ${payoutSymbol(request.branchId)} rewards`,
	getBackLink: earnLink
});

/**
 * Build steps for recovering stashed collateral via claimAllCollGains().
 *
 * Used when the deposit is already 0 (a prior full withdraw left the collateral
 * gain stashed): withdrawFromSP(0, true) would revert _requireUserHasDeposit,
 * so the dedicated claimAllCollGains() entrypoint is required.
 */
export async function getEarnClaimCollSteps(
	request: EarnClaimCollRequest
): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'claimColl',
			label: 'Claim Collateral',
			send: (writeContract) => executeClaimColl(writeContract, request)
		}
	];
}

async function executeClaimColl(
	writeContract: WriteContract,
	request: EarnClaimCollRequest
): Promise<WalletAnswer> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	return writeContract({
		...stabilityPool,
		account: request.account,
		functionName: 'claimAllCollGains',
		args: []
	});
}

/**
 * The recipe for recovering stashed collateral
 */
export const earnClaimCollRecipe = defineRecipe<EarnClaimCollRequest>({
	title: 'Claim Stashed Collateral',
	invalidates: ['balances', 'earn'],
	getSteps: getEarnClaimCollSteps,
	getSuccessMessage: (request) =>
		`Successfully claimed your stashed ${payoutSymbol(request.branchId)}`,
	getBackLink: earnLink
});

/**
 * Build steps for compounding BOLD rewards (re-deposit yield without claiming collateral)
 */
export async function getEarnCompoundSteps(
	request: EarnCompoundRequest
): Promise<Web3FlowStepOptions[]> {
	return [
		{
			id: 'compound',
			label: 'Compound BOLD Rewards',
			send: (writeContract) => executeCompound(writeContract, request)
		}
	];
}

/**
 * Execute the compound transaction
 * Calls withdrawFromSP(0, false) to realize BOLD yield into deposit without claiming collateral
 */
async function executeCompound(
	writeContract: WriteContract,
	request: EarnCompoundRequest
): Promise<WalletAnswer> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	// Withdraw 0 BOLD with claim = false to compound BOLD yield without claiming collateral
	return writeContract({
		...stabilityPool,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [0n, false]
	});
}

/**
 * The recipe for compounding BOLD rewards
 */
export const earnCompoundRecipe = defineRecipe<EarnCompoundRequest>({
	title: 'Compound BOLD Rewards',
	invalidates: ['earn', 'branches'],
	getSteps: getEarnCompoundSteps,
	getSuccessMessage: (request) =>
		`Successfully compounded BOLD rewards in ${getBranch(request.branchId).symbol} Stability Pool`,
	getBackLink: earnLink
});
