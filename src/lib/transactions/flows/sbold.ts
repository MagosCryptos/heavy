// SBOLD vault transaction flows (deposit and redeem)

import { writeContract, readContract } from '@wagmi/core';
import { wagmiConfig, getProtocolContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { getSboldContract, isSboldEnabled, SBOLD_ADDRESS } from '#lib/sbold/index.js';
import type {
	SboldDepositRequest,
	SboldRedeemRequest,
	TxStepDefinition,
	TxFlowLink
} from '../types';
import { maxUint256 } from 'viem';

/**
 * Check if BOLD approval is needed for SBOLD deposit
 */
export async function needsBoldApprovalForSbold(
	account: `0x${string}`,
	amount: bigint
): Promise<boolean> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		return false;
	}

	const boldToken = getProtocolContract('BoldToken');

	const allowance = await readContract(wagmiConfig, {
		...boldToken,
		functionName: 'allowance',
		args: [account, SBOLD_ADDRESS]
	});

	return allowance < amount;
}

/**
 * Approve BOLD for SBOLD vault
 */
export async function approveBoldForSbold(
	account: `0x${string}`,
	amount: bigint,
	useInfinite: boolean = true
): Promise<`0x${string}`> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		throw new Error('SBOLD is not enabled');
	}

	const boldToken = getProtocolContract('BoldToken');

	return writeContract(wagmiConfig, {
		...boldToken,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account,
		functionName: 'approve',
		args: [SBOLD_ADDRESS, useInfinite ? maxUint256 : amount]
	});
}

/**
 * Build steps for SBOLD deposit
 */
export async function getSboldDepositSteps(
	request: SboldDepositRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Check if BOLD approval is needed
	const needsApproval = await needsBoldApprovalForSbold(request.account, request.boldAmount);

	if (needsApproval) {
		steps.push({
			id: 'approve',
			label: 'Approve BOLD',
			execute: async () => {
				return approveBoldForSbold(request.account, request.boldAmount);
			}
		});
	}

	// Deposit step
	steps.push({
		id: 'deposit',
		label: 'Deposit BOLD for sBOLD',
		execute: async () => {
			return executeSboldDeposit(request);
		}
	});

	return steps;
}

/**
 * Execute SBOLD deposit
 */
async function executeSboldDeposit(request: SboldDepositRequest): Promise<`0x${string}`> {
	const sboldContract = getSboldContract();

	return writeContract(wagmiConfig, {
		...sboldContract,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'deposit',
		args: [request.boldAmount, request.account]
	});
}

/**
 * Build steps for SBOLD redeem
 */
export async function getSboldRedeemSteps(
	request: SboldRedeemRequest
): Promise<TxStepDefinition[]> {
	// Redeem doesn't need approval - just one step
	return [
		{
			id: 'redeem',
			label: 'Redeem sBOLD for BOLD',
			execute: async () => {
				return executeSboldRedeem(request);
			}
		}
	];
}

/**
 * Execute SBOLD redeem
 */
async function executeSboldRedeem(request: SboldRedeemRequest): Promise<`0x${string}`> {
	const sboldContract = getSboldContract();

	return writeContract(wagmiConfig, {
		...sboldContract,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'redeem',
		args: [request.sboldAmount, request.account, request.account]
	});
}

/**
 * Get flow definition for SBOLD deposit
 */
export function getSboldDepositFlowDefinition(request: SboldDepositRequest) {
	return {
		title: 'Deposit BOLD to sBOLD Vault',
		getSteps: () => getSboldDepositSteps(request),
		getSuccessMessage: () => 'Successfully deposited BOLD to sBOLD vault',
		getBackLink: (): TxFlowLink => ({ path: 'earn/sbold/', label: 'Back to sBOLD' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'earn/sbold/', label: 'View sBOLD Position' })
	};
}

/**
 * Get flow definition for SBOLD redeem
 */
export function getSboldRedeemFlowDefinition(request: SboldRedeemRequest) {
	return {
		title: 'Redeem sBOLD for BOLD',
		getSteps: () => getSboldRedeemSteps(request),
		getSuccessMessage: () => 'Successfully redeemed sBOLD for BOLD',
		getBackLink: (): TxFlowLink => ({ path: 'earn/sbold/', label: 'Back to sBOLD' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'earn/sbold/', label: 'View sBOLD Position' })
	};
}
