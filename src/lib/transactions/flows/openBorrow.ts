// Open Borrow Position (Open Trove) flow

import { getBranchContract, getProtocolContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { getBranch, isWethBranch } from '#lib/web3/env.js';
import { sendChecked } from '../write';
import { getOpenTroveHints } from '../hints';
import { needsCollateralApprovalForZapper, approveCollateralForZapper } from '../approvals';
import { withOwnerIndexRetry } from '../retry';
import { findFreeOwnerIndex } from '../ownerIndex';
import { ETH_GAS_COMPENSATION } from '../constants';
import type { OpenBorrowRequest, TxStepDefinition, TxFlowLink } from '../types';
import type { Address } from '#lib/types/index.js';

// Collateral symbols by branch index

/**
 * Build steps for opening a borrow position
 */
export async function getOpenBorrowSteps(request: OpenBorrowRequest): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];
	const collSymbol = getBranch(request.branchId).symbol;

	// Both ETH and LST opens route through a Zapper. ETH accepts raw ETH (no
	// token approval). LST opens go through the LeverageLSTZapper, so the
	// collateral is approved to the zapper (not BorrowerOperations).
	if (!isWethBranch(request.branchId)) {
		// Check if approval is needed
		const needsApproval = await needsCollateralApprovalForZapper(
			request.branchId,
			request.account,
			request.collateralAmount
		);

		if (needsApproval) {
			steps.push({
				id: 'approve',
				label: `Approve ${collSymbol}`,
				execute: async () => {
					return approveCollateralForZapper(
						request.account,
						request.branchId,
						request.collateralAmount
					);
				}
			});
		}
	}

	// Open trove step
	steps.push({
		id: 'openTrove',
		label: 'Open Position',
		execute: async () => {
			return executeOpenTrove(request);
		}
	});

	return steps;
}

/**
 * Execute the open trove transaction
 */
async function executeOpenTrove(request: OpenBorrowRequest): Promise<`0x${string}`> {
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
	const zapperAddress = isWethBranch(request.branchId)
		? getBranchContract(request.branchId, 'LeverageWETHZapper').address
		: getBranchContract(request.branchId, 'LeverageLSTZapper').address;
	const firstFree = await findFreeOwnerIndex(request.branchId, zapperAddress, request.account);

	return withOwnerIndexRetry(firstFree, (ownerIndex) => {
		const ownerIndexBn = BigInt(ownerIndex);
		const zeroAddress = '0x0000000000000000000000000000000000000000' as Address;
		// When delegating to a batch manager the protocol requires
		// annualInterestRate == 0 (the batch's rate applies instead).
		const batchManager = request.batchManager ?? zeroAddress;
		const annualInterestRate = request.batchManager ? 0n : request.interestRate;

		// Both branches open through a Zapper. The protocol's _openTrove pulls
		// ETH_GAS_COMPENSATION in WETH from the caller; each Zapper wraps the raw
		// ETH sent as `value` to fund that gas deposit. A direct
		// BorrowerOperations.openTrove would revert for callers holding no WETH.
		if (isWethBranch(request.branchId)) {
			// ETH branch - WETH zapper: collateral itself is the raw ETH `value`,
			// so collAmount is 0 and value = collateral + gas compensation.
			const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');

			return sendChecked({
				...zapper,
				// Pinned: see assertExecutionContext in context.svelte.ts
				chainId: CHAIN_CONFIG.id,
				account: request.account,
				functionName: 'openTroveWithRawETH',
				args: [
					{
						owner: request.account,
						ownerIndex: ownerIndexBn,
						collAmount: 0n, // Collateral sent as value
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
				value: request.collateralAmount + ETH_GAS_COMPENSATION
			});
		} else {
			// LST branch - LST zapper: the LST collateral is pulled via
			// transferFrom (approved to the zapper above) and passed as collAmount;
			// value carries only the ETH gas compensation the zapper wraps to WETH.
			const zapper = getBranchContract(request.branchId, 'LeverageLSTZapper');

			return sendChecked({
				...zapper,
				// Pinned: see assertExecutionContext in context.svelte.ts
				chainId: CHAIN_CONFIG.id,
				account: request.account,
				functionName: 'openTroveWithRawETH',
				args: [
					{
						owner: request.account,
						ownerIndex: ownerIndexBn,
						collAmount: request.collateralAmount,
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
				value: ETH_GAS_COMPENSATION
			});
		}
	});
}

/**
 * Get flow definition for opening a borrow position
 */
export function getOpenBorrowFlowDefinition(request: OpenBorrowRequest) {
	const collSymbol = getBranch(request.branchId).symbol;

	return {
		title: 'Open Borrow Position',
		getSteps: () => getOpenBorrowSteps(request),
		getSuccessMessage: () => `Successfully opened a ${collSymbol} borrow position`,
		getBackLink: (): TxFlowLink => ({
			path: `borrow/${collSymbol.toLowerCase()}/`,
			label: 'Back to Borrow'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
