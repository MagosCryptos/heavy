// Close Trove flow - repay all debt and withdraw collateral

import { getBranchContract, getProtocolContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import { needsApproval, approveBold } from '../approvals';
import { assertTroveOwner, getLatestTroveData, isZapperTroveReceiver } from '../troveData';
import type { CloseTroveRequest, TxStepDefinition, TxFlowLink } from '../types';
import { loanLink } from '../links';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * Build steps for closing a trove
 */
export async function getCloseTroveSteps(request: CloseTroveRequest): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	const troveIdBn = BigInt(request.troveId);

	await assertTroveOwner(request.branchId, troveIdBn, request.account);

	// Closing burns the entire debt *including interest accrued up to the
	// closing block* (getLatestTroveData.entireDebt), not the stale recorded
	// Troves.debt. Approve entireDebt + 10% headroom so the extra interest that
	// accrues between now and mining can't leave the allowance short.
	const { entireDebt } = await getLatestTroveData(request.branchId, troveIdBn);
	const approveAmount = entireDebt + entireDebt / 10n;

	// The ETH branch closes through the zapper, which pays the collateral out
	// as raw ETH, but only for troves whose receiver it is (the ones it
	// opened). Any other ETH-branch trove closes on BorrowerOperations, which
	// pays out WETH and burns the BOLD without an allowance.
	const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');
	const viaZapper =
		request.branchId === 0 &&
		(await isZapperTroveReceiver(request.branchId, troveIdBn, zapper.address));
	const paysWeth = request.branchId === 0 && !viaZapper;

	// The contract that pulls BOLD to repay is the spender that must be
	// approved: the zapper on the ETH branch (closeTroveToRawETH), otherwise
	// BorrowerOperations. Approving the wrong one makes the close revert.
	const boldToken = getProtocolContract('BoldToken');
	const spender = viaZapper
		? zapper.address
		: getBranchContract(request.branchId, 'BorrowerOperations').address;

	const needsBold =
		!paysWeth && (await needsApproval(boldToken.address, request.account, spender, approveAmount));

	if (needsBold) {
		steps.push({
			id: 'approveBold',
			label: 'Approve BOLD',
			execute: async () => {
				return approveBold(request.account, spender, approveAmount);
			}
		});
	}

	// Close trove step
	steps.push({
		id: 'closeTrove',
		label: paysWeth ? 'Close Position (collateral as WETH)' : 'Close Position',
		execute: async () => {
			return executeCloseTrove(request, viaZapper);
		}
	});

	return steps;
}

/**
 * Execute the close trove transaction
 */
async function executeCloseTrove(
	request: CloseTroveRequest,
	viaZapper: boolean
): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveIdBn = BigInt(request.troveId);

	// The zapper unwraps the WETH collateral and pays it out as raw ETH
	if (viaZapper) {
		const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');

		return sendChecked({
			...zapper,
			// Pinned: see assertExecutionContext in context.svelte.ts
			chainId: CHAIN_CONFIG.id,
			account: request.account,
			functionName: 'closeTroveToRawETH',
			args: [troveIdBn]
		});
	}

	// Standard close through BorrowerOperations
	return sendChecked({
		...borrowerOps,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'closeTrove',
		args: [troveIdBn]
	});
}

/**
 * Get flow definition for closing a trove
 */
export function getCloseTroveFlowDefinition(request: CloseTroveRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';

	return {
		title: 'Close Position',
		getSteps: () => getCloseTroveSteps(request),
		getSuccessMessage: () => `Successfully closed your ${collSymbol} position`,
		getBackLink: (): TxFlowLink => loanLink('loan/close/', request, 'Back to Loan'),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
