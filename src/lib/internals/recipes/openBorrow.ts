// Open Borrow Position (Open Trove) recipe

import { zeroAddress } from 'viem';
import { getBranchContract } from '#lib/internals/web3/index.js';
import { getBranch, isWethBranch } from '#lib/internals/web3/env.js';
import { getOpenTroveHints } from '#lib/internals/troves/hints.js';
import { approvalSteps } from './approvals.js';
import { getLeverageZapper } from '#lib/internals/troves/zapper.js';
import { withOwnerIndexRetry } from './retry.js';
import { findFreeOwnerIndex } from '#lib/internals/troves/ownerIndex.js';
import { ETH_GAS_COMPENSATION } from '#lib/internals/protocol/rules.js';
import { defineRecipe } from './defineRecipe.js';
import type { OpenBorrowRequest } from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';

/**
 * Build steps for opening a borrow position
 */
export async function getOpenBorrowSteps(
	request: OpenBorrowRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];
	const collSymbol = getBranch(request.branchId).symbol;

	// Both ETH and LST opens route through a Zapper. ETH accepts raw ETH (no
	// token approval). LST opens go through the LeverageLSTZapper, so the
	// collateral is approved to the zapper (not BorrowerOperations).
	if (!isWethBranch(request.branchId)) {
		steps.push(
			...(await approvalSteps({
				id: 'approve',
				label: `Approve ${collSymbol}`,
				token: getBranchContract(request.branchId, 'CollToken').address,
				account: request.account,
				spender: getLeverageZapper(request.branchId).address,
				amount: request.collateralAmount
			}))
		);
	}

	// Open trove step
	steps.push({
		id: 'openTrove',
		label: 'Open Position',
		send: (writeContract) => executeOpenTrove(writeContract, request)
	});

	return steps;
}

/**
 * Execute the open trove transaction
 */
async function executeOpenTrove(
	writeContract: WriteContract,
	request: OpenBorrowRequest
): Promise<WalletAnswer> {
	// Get hints for sorted trove insertion
	const { upperHint, lowerHint } = await getOpenTroveHints(
		request.branchId,
		request.interestRate,
		request.batchManager
	);

	// Each owner needs an unused ownerIndex on the branch's zapper; a taken
	// one reverts with TroveExists. Start at the first index never used, and
	// keep the retry for an index taken between that read and submission
	// (the pre-flight simulation reports TroveExists before the wallet).
	const zapper = getLeverageZapper(request.branchId);
	const firstFree = await findFreeOwnerIndex(request.branchId, zapper.address, request.account);

	return withOwnerIndexRetry(firstFree, (ownerIndex) => {
		const ownerIndexBn = BigInt(ownerIndex);
		// When delegating to a batch manager the protocol requires
		// annualInterestRate == 0 (the batch's rate applies instead).
		const batchManager = request.batchManager ?? zeroAddress;
		const annualInterestRate = request.batchManager ? 0n : request.interestRate;

		// Both branches open through a Zapper. The protocol's _openTrove pulls
		// ETH_GAS_COMPENSATION in WETH from the caller; each Zapper wraps the raw
		// ETH sent as `value` to fund that gas deposit. A direct
		// BorrowerOperations.openTrove would revert for callers holding no WETH.
		//
		// ETH branch (WETH zapper): the collateral itself is the raw ETH `value`,
		// so collAmount is 0 and value = collateral + gas compensation.
		// LST branch (LST zapper): the collateral is pulled via transferFrom
		// (approved to the zapper above) and passed as collAmount; value carries
		// only the ETH gas compensation the zapper wraps to WETH.
		const isEthBranch = isWethBranch(request.branchId);

		return writeContract({
			...zapper,
			account: request.account,
			functionName: 'openTroveWithRawETH',
			args: [
				{
					owner: request.account,
					ownerIndex: ownerIndexBn,
					collAmount: isEthBranch ? 0n : request.collateralAmount,
					boldAmount: request.borrowAmount,
					upperHint,
					lowerHint,
					annualInterestRate,
					batchManager,
					maxUpfrontFee: request.maxUpfrontFee,
					addManager: zeroAddress,
					removeManager: zeroAddress,
					receiver: zeroAddress
				}
			],
			value: isEthBranch ? request.collateralAmount + ETH_GAS_COMPENSATION : ETH_GAS_COMPENSATION
		});
	});
}

/**
 * The recipe for opening a borrow position
 */
export const openBorrowRecipe = defineRecipe<OpenBorrowRequest>({
	title: 'Open Borrow Position',
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getOpenBorrowSteps,
	getSuccessMessage: (request) =>
		`Successfully opened a ${getBranch(request.branchId).symbol} borrow position`,
	getBackLink: (request) => ({
		path: `borrow/${getBranch(request.branchId).symbol.toLowerCase()}/`,
		label: 'Back to Borrow'
	})
});
