// Redeem BOLD for collateral flow
//
// Goes through RedemptionHelper (not CollateralRegistry directly): it
// enforces a max fee and per-branch minimum collateral floors derived from
// the simulation the user accepted, so the transaction cannot be filled at
// materially worse terms than previewed.

import { getProtocolContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import { needsApproval, approveToken } from '../approvals';
import type { RedeemBoldRequest, TxStepDefinition, TxFlowLink } from '../types';

const ONE = 10n ** 18n;

/**
 * Build steps for redeeming BOLD
 */
export async function getRedeemBoldSteps(request: RedeemBoldRequest): Promise<TxStepDefinition[]> {
	// Without the per-branch floors the transaction would have no slippage
	// protection at all — refuse before any transaction (including the
	// approval) is sent
	if (request.collRedeemed.length === 0) {
		throw new Error('Redemption preview unavailable. Please try again.');
	}

	const steps: TxStepDefinition[] = [];
	const redemptionHelper = getProtocolContract('RedemptionHelper');
	const boldToken = getProtocolContract('BoldToken');

	// RedemptionHelper pulls the BOLD from the caller, so it is the spender
	const needsBoldApproval = await needsApproval(
		boldToken.address,
		request.account,
		redemptionHelper.address,
		request.amount
	);

	if (needsBoldApproval) {
		steps.push({
			id: 'approve',
			label: 'Approve BOLD',
			execute: async () => {
				return approveToken(
					request.account,
					boldToken.address,
					redemptionHelper.address,
					request.amount
				);
			}
		});
	}

	// Redeem step
	steps.push({
		id: 'redeem',
		label: 'Redeem BOLD',
		// The fee and the floors are the preview's
		quoteBound: true,
		execute: async () => {
			return executeRedeem(request);
		}
	});

	return steps;
}

/**
 * Execute the redemption
 */
async function executeRedeem(request: RedeemBoldRequest): Promise<`0x${string}`> {
	const redemptionHelper = getProtocolContract('RedemptionHelper');

	const maxFeePct = request.feePct + request.slippageTolerance;
	const minCollRedeemed = request.collRedeemed.map(
		(coll) => (coll * (ONE - request.slippageTolerance)) / ONE
	);

	return sendChecked({
		...redemptionHelper,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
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
 * Get flow definition for redeeming BOLD
 */
export function getRedeemBoldFlowDefinition(request: RedeemBoldRequest) {
	return {
		title: 'Redeem BOLD',
		getSteps: () => getRedeemBoldSteps(request),
		getSuccessMessage: () => 'Successfully redeemed BOLD for collateral',
		getBackLink: (): TxFlowLink => ({ path: 'redeem/', label: 'Back to Redeem' }),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
