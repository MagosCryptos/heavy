// Leverage position recipes (open, update, close)

import { zeroAddress } from 'viem';
import { getBranchContract } from '#lib/internals/web3/index.js';
import { isWethBranch, getBranch } from '#lib/internals/web3/env.js';
import type { BranchId } from '#lib/types/index.js';
import { getOpenTroveHints } from '#lib/internals/troves/hints.js';
import { approvalSteps } from './approvals.js';
import { getLeverageZapper, isLeverageZapperReceiver } from '#lib/internals/troves/zapper.js';
import { withOwnerIndexRetry } from './retry.js';
import { findFreeOwnerIndex } from '#lib/internals/troves/ownerIndex.js';
import {
	NOT_ZAPPER_RECEIVER_CLOSE_MESSAGE,
	NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE
} from '#lib/internals/troves/troveData.js';
import { assertQuoteStands } from '#lib/internals/leverage/quotes.js';
import { ETH_GAS_COMPENSATION } from '#lib/internals/protocol/rules.js';
import { defineRecipe } from './defineRecipe.js';
import type {
	OpenLeverageRequest,
	UpdateLeverageRequest,
	LeverUpRequest,
	LeverDownRequest,
	CloseLeverageRequest
} from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';
import { loanLink } from './links.js';

/**
 * Refuse before building steps rather than let the transaction revert, in the
 * words of the action refused: a close is no leverage change
 */
async function assertZapperIsReceiver(
	branchId: BranchId,
	troveId: bigint,
	refusal: string
): Promise<void> {
	if (!(await isLeverageZapperReceiver(branchId, troveId))) throw new Error(refusal);
}

// ============================================
// Open Leveraged Position Recipe
// ============================================

/**
 * Build steps for opening a leveraged position
 */
export async function getOpenLeverageSteps(
	request: OpenLeverageRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];
	const branch = getBranch(request.branchId);
	const isEthBranch = isWethBranch(request.branchId);
	const zapper = getLeverageZapper(request.branchId);

	// For LST branches, check if approval is needed
	if (!isEthBranch) {
		steps.push(
			...(await approvalSteps({
				id: 'approveColl',
				label: `Approve ${branch.symbol}`,
				token: getBranchContract(request.branchId, 'CollToken').address,
				account: request.account,
				spender: zapper.address,
				amount: request.collateralAmount
			}))
		);
	}

	// Open leveraged trove step
	steps.push({
		id: 'openLeveragedTrove',
		label: 'Open Leveraged Position',
		drops: ['quotes'],
		send: (writeContract) => executeOpenLeveragedTrove(writeContract, request)
	});

	return steps;
}

/**
 * Execute the open leveraged trove transaction
 */
async function executeOpenLeveragedTrove(
	writeContract: WriteContract,
	request: OpenLeverageRequest
): Promise<WalletAnswer> {
	const isEthBranch = isWethBranch(request.branchId);
	const zapper = getLeverageZapper(request.branchId);

	await assertQuoteStands(
		{ sells: false, collateral: request.flashLoanAmount, bold: request.boldAmount },
		request.branchId
	);

	// Get hints for the interest rate position
	const { upperHint, lowerHint } = await getOpenTroveHints(
		request.branchId,
		request.interestRate,
		request.batchManager
	);

	// Calculate msg.value
	// For ETH: collAmount + gas compensation
	// For LST: just gas compensation (collateral is pulled via transfer)
	const msgValue = isEthBranch
		? request.collateralAmount + ETH_GAS_COMPENSATION
		: ETH_GAS_COMPENSATION;

	// Each owner needs an unused ownerIndex on the branch's zapper, which is
	// also the one plain borrows open through; a taken one reverts with
	// TroveExists. Start at the first index never used, and keep the retry for
	// an index taken between that read and submission.
	const firstFree = await findFreeOwnerIndex(request.branchId, zapper.address, request.account);

	return withOwnerIndexRetry(firstFree, (ownerIndex) => {
		const params = {
			owner: request.account,
			ownerIndex: BigInt(ownerIndex),
			collAmount: request.collateralAmount,
			flashLoanAmount: request.flashLoanAmount,
			boldAmount: request.boldAmount,
			upperHint,
			lowerHint,
			// Delegating to a batch manager forces annualInterestRate == 0 on-chain.
			annualInterestRate: request.batchManager ? 0n : request.interestRate,
			batchManager: request.batchManager || zeroAddress,
			maxUpfrontFee: request.maxUpfrontFee,
			// Whom the zapper lets act for the owner: nobody, and so anyone may
			// add collateral or repay. It manages the loan itself whatever is
			// said here
			addManager: zeroAddress,
			removeManager: zeroAddress,
			receiver: zeroAddress
		};

		return writeContract({
			...zapper,
			account: request.account,
			functionName: 'openLeveragedTroveWithRawETH',
			args: [params],
			value: msgValue
		});
	});
}

/**
 * The recipe for opening leveraged position
 */
export const openLeverageRecipe = defineRecipe<OpenLeverageRequest>({
	title: 'Open Leveraged Position',
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getOpenLeverageSteps,
	getSuccessMessage: (request) =>
		`Successfully opened leveraged ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => ({
		path: `multiply/${getBranch(request.branchId).symbol.toLowerCase()}/`,
		label: 'Back to Multiply'
	})
});

// ============================================
// Update Leverage Recipe (Lever Up/Down)
// ============================================

/**
 * Build steps for updating leverage (lever up or down)
 */
export async function getUpdateLeverageSteps(
	request: UpdateLeverageRequest
): Promise<Web3FlowStepOptions[]> {
	await assertZapperIsReceiver(
		request.branchId,
		BigInt(request.troveId),
		NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE
	);

	const steps: Web3FlowStepOptions[] = [];

	if (request.direction === 'up') {
		steps.push({
			id: 'leverUpTrove',
			label: 'Increase Leverage',
			drops: ['quotes'],
			send: async (writeContract) => executeLeverUp(writeContract, request)
		});
	} else {
		steps.push({
			id: 'leverDownTrove',
			label: 'Decrease Leverage',
			drops: ['quotes'],
			send: async (writeContract) => executeLeverDown(writeContract, request)
		});
	}

	return steps;
}

/**
 * Execute lever up (increase leverage)
 */
async function executeLeverUp(
	writeContract: WriteContract,
	request: LeverUpRequest
): Promise<WalletAnswer> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	await assertQuoteStands(
		{ sells: false, collateral: request.flashLoanAmount, bold: request.boldAmount },
		request.branchId
	);

	const params = {
		troveId: troveIdBn,
		flashLoanAmount: request.flashLoanAmount,
		boldAmount: request.boldAmount,
		maxUpfrontFee: request.maxUpfrontFee
	};

	return writeContract({
		...zapper,
		account: request.account,
		functionName: 'leverUpTrove',
		args: [params]
	});
}

/**
 * Execute lever down (decrease leverage)
 */
async function executeLeverDown(
	writeContract: WriteContract,
	request: LeverDownRequest
): Promise<WalletAnswer> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	await assertQuoteStands(
		{ sells: true, collateral: request.flashLoanAmount, bold: request.minBoldAmount },
		request.branchId
	);

	const params = {
		troveId: troveIdBn,
		flashLoanAmount: request.flashLoanAmount,
		minBoldAmount: request.minBoldAmount
	};

	return writeContract({
		...zapper,
		account: request.account,
		functionName: 'leverDownTrove',
		args: [params]
	});
}

/**
 * The recipe for updating leverage
 */
const leverageAction = (request: UpdateLeverageRequest) =>
	request.direction === 'up' ? 'Increase' : 'Decrease';

export const updateLeverageRecipe = defineRecipe<UpdateLeverageRequest>({
	title: (request) => `${leverageAction(request)} Leverage`,
	ownTrove: true,
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getUpdateLeverageSteps,
	getSuccessMessage: (request) =>
		`Successfully ${leverageAction(request).toLowerCase()}d leverage on ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/leverage/', request, 'Back to Position')
});

// ============================================
// Close Leveraged Position Recipe
// ============================================

/**
 * Build steps for closing a leveraged position
 */
export async function getCloseLeverageSteps(
	request: CloseLeverageRequest
): Promise<Web3FlowStepOptions[]> {
	await assertZapperIsReceiver(
		request.branchId,
		BigInt(request.troveId),
		NOT_ZAPPER_RECEIVER_CLOSE_MESSAGE
	);

	return [
		{
			id: 'closeLeveragedTrove',
			label: 'Close Leveraged Position',
			drops: ['quotes'],
			send: async (writeContract) => executeCloseLeveragedTrove(writeContract, request)
		}
	];
}

/**
 * Execute close leveraged trove (selling collateral to repay debt)
 */
async function executeCloseLeveragedTrove(
	writeContract: WriteContract,
	request: CloseLeverageRequest
): Promise<WalletAnswer> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	await assertQuoteStands(
		{ sells: true, collateral: request.flashLoanAmount, bold: request.boldAmount },
		request.branchId
	);

	return writeContract({
		...zapper,
		account: request.account,
		functionName: 'closeTroveFromCollateral',
		args: [troveIdBn, request.flashLoanAmount, request.minCollateralAmount]
	});
}

/**
 * The recipe for closing leveraged position
 */
export const closeLeverageRecipe = defineRecipe<CloseLeverageRequest>({
	title: 'Close Leveraged Position',
	ownTrove: true,
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getCloseLeverageSteps,
	getSuccessMessage: (request) =>
		`Successfully closed leveraged ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/close/', request, 'Back to Position')
});
