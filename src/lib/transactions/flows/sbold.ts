// SBOLD vault transaction flows (deposit and redeem)

import { readContract } from '@wagmi/core';
import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';
import { sendChecked } from '../write.js';
import { QuoteMovedError } from '../errors.js';
import { formatSbold, getSboldContract, isSboldEnabled, SBOLD_ADDRESS } from '#lib/sbold/index.js';
import { defineFlow } from '../defineFlow.js';
import type { SboldDepositRequest, SboldRedeemRequest, TxStepDefinition } from '../types.js';

// The vault's deposit and redeem take no minimum out. What the user was shown
// is checked against the vault's own preview as the step starts, so a share
// price that moved since (or was moved, around the transaction) is refused
// rather than accepted at any rate.
const MAX_SHORTFALL_BPS = 50n; // 0.5%

function belowTolerance(now: bigint, shown: bigint): boolean {
	return now < (shown * (10_000n - MAX_SHORTFALL_BPS)) / 10_000n;
}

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
 * Approve BOLD for SBOLD vault: the exact deposit amount, as upstream does.
 * This was the one unlimited approval in the app, leaving the vault able to
 * pull the wallet's whole BOLD balance for good.
 */
async function approveBoldForSbold(account: `0x${string}`, amount: bigint): Promise<`0x${string}`> {
	if (!isSboldEnabled() || !SBOLD_ADDRESS) {
		throw new Error('SBOLD is not enabled');
	}

	const boldToken = getProtocolContract('BoldToken');

	return sendChecked({
		...boldToken,
		account,
		functionName: 'approve',
		args: [SBOLD_ADDRESS, amount]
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

	const shares = await readContract(wagmiConfig, {
		...sboldContract,
		functionName: 'previewDeposit',
		args: [request.boldAmount]
	});
	if (belowTolerance(shares, request.expectedSbold)) {
		throw new QuoteMovedError(
			`The vault would now mint ${formatSbold(shares)} sBOLD for this deposit, not the ~${formatSbold(request.expectedSbold)} you were shown.`
		);
	}

	return sendChecked({
		...sboldContract,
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

	const assets = await readContract(wagmiConfig, {
		...sboldContract,
		functionName: 'previewRedeem',
		args: [request.sboldAmount]
	});
	if (belowTolerance(assets, request.expectedBold)) {
		throw new QuoteMovedError(
			`The vault would now pay ${formatSbold(assets)} BOLD for these shares, not the ~${formatSbold(request.expectedBold)} you were shown.`
		);
	}

	return sendChecked({
		...sboldContract,
		account: request.account,
		functionName: 'redeem',
		args: [request.sboldAmount, request.account, request.account]
	});
}

/**
 * The flow for SBOLD deposit
 */
export const sboldDepositFlow = defineFlow<SboldDepositRequest>({
	title: 'Deposit BOLD to sBOLD Vault',
	invalidates: ['balances', 'sbold', 'branches'],
	getSteps: getSboldDepositSteps,
	getSuccessMessage: () => 'Successfully deposited BOLD to sBOLD vault',
	getBackLink: () => ({ path: 'earn/sbold/', label: 'Back to sBOLD' }),
	getSuccessLink: () => ({ path: 'earn/sbold/', label: 'View sBOLD Position' })
});

/**
 * The flow for SBOLD redeem
 */
export const sboldRedeemFlow = defineFlow<SboldRedeemRequest>({
	title: 'Redeem sBOLD for BOLD',
	invalidates: ['balances', 'sbold', 'branches'],
	getSteps: getSboldRedeemSteps,
	getSuccessMessage: () => 'Successfully redeemed sBOLD for BOLD',
	getBackLink: () => ({ path: 'earn/sbold/', label: 'Back to sBOLD' }),
	getSuccessLink: () => ({ path: 'earn/sbold/', label: 'View sBOLD Position' })
});
