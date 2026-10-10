// Earn Withdraw (Stability Pool withdraw) flow

import { writeContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import type {
	EarnWithdrawRequest,
	EarnClaimRequest,
	EarnClaimCollRequest,
	EarnCompoundRequest,
	TxStepDefinition,
	TxFlowLink
} from '../types';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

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

	return writeContract(wagmiConfig, {
		...stabilityPool,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [request.amount, request.claimRewards]
	});
}

/**
 * Get flow definition for earn withdraw
 */
export function getEarnWithdrawFlowDefinition(request: EarnWithdrawRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Pool';

	return {
		title: 'Withdraw from Stability Pool',
		getSteps: () => getEarnWithdrawSteps(request),
		getSuccessMessage: () =>
			request.claimRewards
				? `Successfully withdrew BOLD and claimed ${collSymbol} rewards`
				: `Successfully withdrew BOLD from ${collSymbol} Stability Pool`,
		getBackLink: (): TxFlowLink => ({
			path: `earn/${collSymbol.toLowerCase()}/`,
			label: 'Back to Earn'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}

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
	return writeContract(wagmiConfig, {
		...stabilityPool,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [0n, true]
	});
}

/**
 * Get flow definition for claiming rewards
 */
export function getEarnClaimFlowDefinition(request: EarnClaimRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Pool';

	return {
		title: 'Claim Stability Pool Rewards',
		getSteps: () => getEarnClaimSteps(request),
		getSuccessMessage: () => `Successfully claimed ${collSymbol} rewards`,
		getBackLink: (): TxFlowLink => ({
			path: `earn/${collSymbol.toLowerCase()}/`,
			label: 'Back to Earn'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}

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

	return writeContract(wagmiConfig, {
		...stabilityPool,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'claimAllCollGains',
		args: []
	});
}

/**
 * Get flow definition for recovering stashed collateral
 */
export function getEarnClaimCollFlowDefinition(request: EarnClaimCollRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Pool';

	return {
		title: 'Claim Stashed Collateral',
		getSteps: () => getEarnClaimCollSteps(request),
		getSuccessMessage: () => `Successfully claimed your stashed ${collSymbol}`,
		getBackLink: (): TxFlowLink => ({
			path: `earn/${collSymbol.toLowerCase()}/`,
			label: 'Back to Earn'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}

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
	return writeContract(wagmiConfig, {
		...stabilityPool,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'withdrawFromSP',
		args: [0n, false]
	});
}

/**
 * Get flow definition for compounding BOLD rewards
 */
export function getEarnCompoundFlowDefinition(request: EarnCompoundRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Pool';

	return {
		title: 'Compound BOLD Rewards',
		getSteps: () => getEarnCompoundSteps(request),
		getSuccessMessage: () => `Successfully compounded BOLD rewards in ${collSymbol} Stability Pool`,
		getBackLink: (): TxFlowLink => ({
			path: `earn/${collSymbol.toLowerCase()}/`,
			label: 'Back to Earn'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
