// Close Trove recipe - repay all debt and withdraw collateral

import { getBranchContract, getProtocolContract } from '#lib/internals/web3/index.js';
import { getBranch, isWethBranch } from '#lib/internals/web3/env.js';
import { approvalSteps, closeApprovalAmount } from './approvals.js';
import { getLatestTroveData, isZapperTroveReceiver } from '#lib/internals/troves/troveData.js';
import { defineRecipe } from './defineRecipe.js';
import type { CloseTroveRequest } from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';
import { loanLink } from './links.js';

/**
 * Build steps for closing a trove
 */
export async function getCloseTroveSteps(
	request: CloseTroveRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];

	const troveIdBn = BigInt(request.troveId);

	// The ETH branch closes through the zapper, which pays the collateral out
	// as raw ETH, but only for troves whose receiver it is (the ones it
	// opened). Any other trove closes on BorrowerOperations, which pays out the
	// branch's collateral token (WETH on the ETH branch).
	const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');
	const viaZapper =
		isWethBranch(request.branchId) &&
		(await isZapperTroveReceiver(request.branchId, troveIdBn, zapper.address));
	const paysWeth = isWethBranch(request.branchId) && !viaZapper;

	// BorrowerOperations burns the debt from the caller (BorrowerOperations.sol
	// :743), which needs no allowance. The zapper pulls it with transferFrom
	// first, so it must be approved for the entire debt *including interest
	// accrued up to the closing block* (getLatestTroveData.entireDebt), not the
	// stale recorded Troves.debt, with room for what accrues until the close
	// lands.
	if (viaZapper) {
		const { entireDebt } = await getLatestTroveData(request.branchId, troveIdBn);
		const approveAmount = closeApprovalAmount(entireDebt);

		steps.push(
			...(await approvalSteps({
				id: 'approveBold',
				label: 'Approve BOLD',
				token: getProtocolContract('BoldToken').address,
				account: request.account,
				spender: zapper.address,
				amount: approveAmount
			}))
		);
	}

	// Close trove step
	steps.push({
		id: 'closeTrove',
		label: paysWeth ? 'Close Position (collateral as WETH)' : 'Close Position',
		send: (writeContract) => executeCloseTrove(writeContract, request, viaZapper)
	});

	return steps;
}

/**
 * Execute the close trove transaction
 */
async function executeCloseTrove(
	writeContract: WriteContract,
	request: CloseTroveRequest,
	viaZapper: boolean
): Promise<WalletAnswer> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveIdBn = BigInt(request.troveId);

	// The zapper unwraps the WETH collateral and pays it out as raw ETH
	if (viaZapper) {
		const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');

		return writeContract({
			...zapper,
			account: request.account,
			functionName: 'closeTroveToRawETH',
			args: [troveIdBn]
		});
	}

	// Standard close through BorrowerOperations
	return writeContract({
		...borrowerOps,
		account: request.account,
		functionName: 'closeTrove',
		args: [troveIdBn]
	});
}

/**
 * The recipe for closing a trove
 */
export const closeTroveRecipe = defineRecipe<CloseTroveRequest>({
	title: 'Close Position',
	ownTrove: true,
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getCloseTroveSteps,
	getSuccessMessage: (request) =>
		`Successfully closed your ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/close/', request, 'Back to Loan')
});
