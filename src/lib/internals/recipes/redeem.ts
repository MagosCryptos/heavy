// Redeem BOLD for collateral recipe
//
// Goes through RedemptionHelper (not CollateralRegistry directly): it
// enforces a max fee and per-branch minimum collateral floors derived from
// the simulation the user accepted, so the transaction cannot be filled at
// materially worse terms than previewed.

import { getProtocolContract } from '#lib/internals/web3/index.js';
import { approvalSteps } from './approvals.js';
import { defineRecipe } from './defineRecipe.js';
import type { RedeemBoldRequest } from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';

const ONE = 10n ** 18n;

/**
 * Build steps for redeeming BOLD
 */
export async function getRedeemBoldSteps(
	request: RedeemBoldRequest
): Promise<Web3FlowStepOptions[]> {
	// Without the per-branch floors the transaction would have no slippage
	// protection at all — refuse before any transaction (including the
	// approval) is sent
	if (request.collRedeemed.length === 0) {
		throw new Error('Redemption preview unavailable. Please try again.');
	}

	const steps: Web3FlowStepOptions[] = [];
	const redemptionHelper = getProtocolContract('RedemptionHelper');
	const boldToken = getProtocolContract('BoldToken');

	// RedemptionHelper pulls the BOLD from the caller, so it is the spender
	steps.push(
		...(await approvalSteps({
			id: 'approve',
			label: 'Approve BOLD',
			token: boldToken.address,
			account: request.account,
			spender: redemptionHelper.address,
			amount: request.amount
		}))
	);

	// Redeem step
	steps.push({
		id: 'redeem',
		label: 'Redeem BOLD',
		// The fee and the floors are the preview's
		drops: ['quotes'],
		send: (writeContract) => executeRedeem(writeContract, request)
	});

	return steps;
}

/**
 * Execute the redemption
 */
async function executeRedeem(
	writeContract: WriteContract,
	request: RedeemBoldRequest
): Promise<WalletAnswer> {
	const redemptionHelper = getProtocolContract('RedemptionHelper');

	const maxFeePct = request.feePct + request.slippageTolerance;
	const minCollRedeemed = request.collRedeemed.map(
		(coll) => (coll * (ONE - request.slippageTolerance)) / ONE
	);

	return writeContract({
		...redemptionHelper,
		account: request.account,
		functionName: 'redeemCollateral',
		args: [
			request.amount,
			// 0 means unlimited iterations on-chain — passed through verbatim
			BigInt(request.maxIterationsPerCollateral),
			maxFeePct,
			minCollRedeemed
		]
	});
}

/**
 * The recipe for redeeming BOLD
 */
export const redeemBoldRecipe = defineRecipe<RedeemBoldRequest>({
	title: 'Redeem BOLD',
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getRedeemBoldSteps,
	getSuccessMessage: () => 'Successfully redeemed BOLD for collateral',
	getBackLink: () => ({ path: 'redeem/', label: 'Back to Redeem' })
});
