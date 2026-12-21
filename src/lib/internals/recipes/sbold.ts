// SBOLD vault transaction recipes (deposit and redeem)

import {
	readContract,
	Web3TermsMovedError,
	writeContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';
import { approvalSteps } from './approvals.js';
import {
	formatSbold,
	getSboldContract,
	isSboldEnabled,
	SBOLD_ADDRESS
} from '#lib/internals/sbold/vault.js';
import { defineRecipe } from './defineRecipe.js';
import { FlowRefusal } from './startError.js';
import type { SboldDepositRequest, SboldRedeemRequest } from './types.js';

// The vault's deposit and redeem take no minimum out. What the user was shown
// is checked against the vault's own preview as the step starts, so a share
// price that moved since (or was moved, around the transaction) is refused
// rather than accepted at any rate.
const MAX_SHORTFALL_BPS = 50n; // 0.5%

function belowTolerance(now: bigint, shown: bigint): boolean {
	return now < (shown * (10_000n - MAX_SHORTFALL_BPS)) / 10_000n;
}

/**
 * Build steps for SBOLD deposit
 */
export async function getSboldDepositSteps(
	request: SboldDepositRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];

	if (isSboldEnabled() && SBOLD_ADDRESS) {
		// Before the approval, which was asked for, and paid for, and left in
		// place by a deposit the vault then refused
		const most = await readContract(wagmiConfig, {
			...getSboldContract(),
			functionName: 'maxDeposit',
			args: [request.account]
		});
		if (most < request.boldAmount) {
			throw new FlowRefusal(
				"The sBOLD vault takes no deposits right now. It takes none while it is paused, holds more collateral from liquidations than its limit, or can't price that collateral."
			);
		}

		// The exact deposit amount, as upstream does: the one unlimited approval
		// in the app once left the vault able to pull the wallet's whole BOLD
		// balance for good
		steps.push(
			...(await approvalSteps({
				id: 'approve',
				label: 'Approve BOLD',
				token: getProtocolContract('BoldToken').address,
				account: request.account,
				spender: SBOLD_ADDRESS,
				amount: request.boldAmount
			}))
		);
	}

	// Deposit step
	steps.push({
		id: 'deposit',
		label: 'Deposit BOLD for sBOLD',
		send: () => executeSboldDeposit(request)
	});

	return steps;
}

/**
 * Execute SBOLD deposit
 */
async function executeSboldDeposit(request: SboldDepositRequest): Promise<WalletAnswer> {
	const sboldContract = getSboldContract();

	const shares = await readContract(wagmiConfig, {
		...sboldContract,
		functionName: 'previewDeposit',
		args: [request.boldAmount]
	});
	if (belowTolerance(shares, request.expectedSbold)) {
		throw new Web3TermsMovedError(
			`The vault would now mint ${formatSbold(shares)} sBOLD for this deposit, not the ~${formatSbold(request.expectedSbold)} you were shown.`
		);
	}

	return writeContract({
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
): Promise<Web3FlowStepOptions[]> {
	// Redeem doesn't need approval - just one step
	return [
		{
			id: 'redeem',
			label: 'Redeem sBOLD for BOLD',
			send: () => executeSboldRedeem(request)
		}
	];
}

/**
 * Execute SBOLD redeem
 */
async function executeSboldRedeem(request: SboldRedeemRequest): Promise<WalletAnswer> {
	const sboldContract = getSboldContract();

	const assets = await readContract(wagmiConfig, {
		...sboldContract,
		functionName: 'previewRedeem',
		args: [request.sboldAmount]
	});
	if (belowTolerance(assets, request.expectedBold)) {
		throw new Web3TermsMovedError(
			`The vault would now pay ${formatSbold(assets)} BOLD for these shares, not the ~${formatSbold(request.expectedBold)} you were shown.`
		);
	}

	return writeContract({
		...sboldContract,
		account: request.account,
		functionName: 'redeem',
		args: [request.sboldAmount, request.account, request.account]
	});
}

/**
 * The recipe for SBOLD deposit
 */
export const sboldDepositRecipe = defineRecipe<SboldDepositRequest>({
	title: 'Deposit BOLD to sBOLD Vault',
	invalidates: ['balances', 'sbold', 'branches'],
	getSteps: getSboldDepositSteps,
	getSuccessMessage: () => 'Successfully deposited BOLD to sBOLD vault',
	getBackLink: () => ({ path: 'earn/sbold/', label: 'Back to sBOLD' }),
	getSuccessLink: () => ({ path: 'earn/sbold/', label: 'View sBOLD Position' })
});

/**
 * The recipe for SBOLD redeem
 */
export const sboldRedeemRecipe = defineRecipe<SboldRedeemRequest>({
	title: 'Redeem sBOLD for BOLD',
	invalidates: ['balances', 'sbold', 'branches'],
	getSteps: getSboldRedeemSteps,
	getSuccessMessage: () => 'Successfully redeemed sBOLD for BOLD',
	getBackLink: () => ({ path: 'earn/sbold/', label: 'Back to sBOLD' }),
	getSuccessLink: () => ({ path: 'earn/sbold/', label: 'View sBOLD Position' })
});
