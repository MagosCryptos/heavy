// Earn Withdraw (Stability Pool withdraw) flow

import { getBranchContract } from '#lib/web3/index.js';
import { getBranch } from '#lib/web3/env.js';
import { sendChecked } from '../write.js';
import { defineFlow } from '../defineFlow.js';
import { earnLink } from '../links.js';
import type {
	EarnWithdrawRequest,
	EarnClaimRequest,
	EarnClaimCollRequest,
	EarnCompoundRequest,
	TxStepDefinition
} from '../types.js';

/**
 * Decide whether a stability-pool withdraw should claim collateral gains.
 *
 * A full exit (withdraw == entire deposit) must force the claim: otherwise the
 * pending collateral gain is stashed and, with the deposit at 0, becomes
 * unclaimable via withdrawFromSP (it reverts _requireUserHasDeposit) — the user
 * would have to fall back to claimAllCollGains(). For partial withdraws the
 * user's checkbox choice is honored.
 */
export function resolveClaimRewards(
	withdrawWei: bigint,
	depositWei: bigint,
	claimChecked: boolean
): boolean {
	const isFullWithdraw = withdrawWei > 0n && withdrawWei === depositWei;
	return isFullWithdraw || claimChecked;
}

/**
 * Build steps for withdrawing from stability pool
 */
export async function getEarnWithdrawSteps(
	request: EarnWithdrawRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Single step: withdraw (optionally claiming rewards)
	steps.push({
		id: 'withdraw',
		label: request.claimRewards ? 'Withdraw & Claim Rewards' : 'Withdraw from Stability Pool',
		execute: async () => {
			return executeWithdraw(request);
		}
	});

	return steps;
}

/**
 * Execute the stability pool withdrawal
 */
async function executeWithdraw(request: EarnWithdrawRequest): Promise<`0x${string}`> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	return sendChecked({
		...stabilityPool,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [request.amount, request.claimRewards]
	});
}

/**
 * The flow for earn withdraw
 */
export const earnWithdrawFlow = defineFlow<EarnWithdrawRequest>({
	title: 'Withdraw from Stability Pool',
	invalidates: ['balances', 'earn', 'branches'],
	getSteps: getEarnWithdrawSteps,
	getSuccessMessage: (request) => {
		const collSymbol = getBranch(request.branchId).symbol;
		return request.claimRewards
			? `Successfully withdrew BOLD and claimed ${collSymbol} rewards`
			: `Successfully withdrew BOLD from ${collSymbol} Stability Pool`;
	},
	getBackLink: earnLink
});

/**
 * Build steps for claiming stability pool rewards only
 */
export async function getEarnClaimSteps(request: EarnClaimRequest): Promise<TxStepDefinition[]> {
	return [
		{
			id: 'claim',
			label: 'Claim Rewards',
			execute: async () => {
				return executeClaim(request);
			}
		}
	];
}

/**
 * Execute the claim rewards transaction
 */
async function executeClaim(request: EarnClaimRequest): Promise<`0x${string}`> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	// Withdraw 0 BOLD with claim = true to just claim rewards
	return sendChecked({
		...stabilityPool,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [0n, true]
	});
}

/**
 * The flow for claiming rewards
 */
export const earnClaimFlow = defineFlow<EarnClaimRequest>({
	title: 'Claim Stability Pool Rewards',
	invalidates: ['balances', 'earn', 'branches'],
	getSteps: getEarnClaimSteps,
	getSuccessMessage: (request) =>
		`Successfully claimed ${getBranch(request.branchId).symbol} rewards`,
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
): Promise<TxStepDefinition[]> {
	return [
		{
			id: 'claimColl',
			label: 'Claim Collateral',
			execute: async () => {
				return executeClaimColl(request);
			}
		}
	];
}

async function executeClaimColl(request: EarnClaimCollRequest): Promise<`0x${string}`> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	return sendChecked({
		...stabilityPool,
		account: request.account,
		functionName: 'claimAllCollGains',
		args: []
	});
}

/**
 * The flow for recovering stashed collateral
 */
export const earnClaimCollFlow = defineFlow<EarnClaimCollRequest>({
	title: 'Claim Stashed Collateral',
	invalidates: ['balances', 'earn'],
	getSteps: getEarnClaimCollSteps,
	getSuccessMessage: (request) =>
		`Successfully claimed your stashed ${getBranch(request.branchId).symbol}`,
	getBackLink: earnLink
});

/**
 * Build steps for compounding BOLD rewards (re-deposit yield without claiming collateral)
 */
export async function getEarnCompoundSteps(
	request: EarnCompoundRequest
): Promise<TxStepDefinition[]> {
	return [
		{
			id: 'compound',
			label: 'Compound BOLD Rewards',
			execute: async () => {
				return executeCompound(request);
			}
		}
	];
}

/**
 * Execute the compound transaction
 * Calls withdrawFromSP(0, false) to realize BOLD yield into deposit without claiming collateral
 */
async function executeCompound(request: EarnCompoundRequest): Promise<`0x${string}`> {
	const stabilityPool = getBranchContract(request.branchId, 'StabilityPool');

	// Withdraw 0 BOLD with claim = false to compound BOLD yield without claiming collateral
	return sendChecked({
		...stabilityPool,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [0n, false]
	});
}

/**
 * The flow for compounding BOLD rewards
 */
export const earnCompoundFlow = defineFlow<EarnCompoundRequest>({
	title: 'Compound BOLD Rewards',
	invalidates: ['earn', 'branches'],
	getSteps: getEarnCompoundSteps,
	getSuccessMessage: (request) =>
		`Successfully compounded BOLD rewards in ${getBranch(request.branchId).symbol} Stability Pool`,
	getBackLink: earnLink
});
