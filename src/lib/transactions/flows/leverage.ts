// Leverage position flows (open, update, close)

import { zeroAddress } from 'viem';
import { getBranchContract, getBranch } from '#lib/web3/index.js';
import { isWethBranch } from '#lib/web3/env.js';
import { sendChecked } from '../write.js';
import { LeverageLSTZapper } from '#lib/abi/index.js';
import type { BranchId } from '#lib/types/index.js';
import { getOpenTroveHints } from '../hints.js';
import { needsApproval, approveToken } from '../approvals.js';
import { withOwnerIndexRetry } from '../retry.js';
import { findFreeOwnerIndex } from '#lib/troves/ownerIndex.js';
import {
	assertTroveOwner,
	isZapperTroveReceiver,
	NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE
} from '#lib/troves/troveData.js';
import { ETH_GAS_COMPENSATION } from '#lib/utils/protocol.js';
import { defineFlow } from '../defineFlow.js';
import type {
	OpenLeverageRequest,
	UpdateLeverageRequest,
	LeverUpRequest,
	LeverDownRequest,
	CloseLeverageRequest,
	TxStepDefinition
} from '../types.js';
import { loanLink } from '../links.js';

/**
 * Get the appropriate leverage zapper for a branch
 * - Branch 0 (ETH): LeverageWETHZapper
 * - Branch 1, 2 (LSTs): LeverageLSTZapper
 */
function getLeverageZapper(branchId: BranchId) {
	const isEthBranch = isWethBranch(branchId);

	const zapper = isEthBranch
		? getBranchContract(branchId, 'LeverageWETHZapper')
		: getBranchContract(branchId, 'LeverageLSTZapper');

	// Both zapper ABIs declare identical signatures for every function this
	// flow calls, but viem rejects the WETH|LST union for writeContract —
	// pin the type to one ABI. Type-only cast; the runtime object is
	// unchanged.
	return {
		address: zapper.address,
		abi: zapper.abi as typeof LeverageLSTZapper
	};
}

/**
 * Whether the branch's leverage zapper can lever, or close from collateral,
 * this trove. All three pay out through the zapper, which the contract only
 * allows when the zapper is the trove's receiver: true for every trove a
 * zapper opened, whether or not the subgraph flags it mightBeLeveraged.
 */
export async function isLeverageZapperReceiver(
	branchId: BranchId,
	troveId: bigint
): Promise<boolean> {
	return isZapperTroveReceiver(branchId, troveId, getLeverageZapper(branchId).address);
}

/** Refuse before building steps rather than let the transaction revert */
async function assertZapperIsReceiver(branchId: BranchId, troveId: bigint): Promise<void> {
	if (!(await isLeverageZapperReceiver(branchId, troveId))) {
		throw new Error(NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE);
	}
}

// ============================================
// Open Leveraged Position Flow
// ============================================

/**
 * Build steps for opening a leveraged position
 */
export async function getOpenLeverageSteps(
	request: OpenLeverageRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];
	const branch = getBranch(request.branchId);
	const isEthBranch = isWethBranch(request.branchId);
	const zapper = getLeverageZapper(request.branchId);

	// For LST branches, check if approval is needed
	if (!isEthBranch) {
		const collToken = getBranchContract(request.branchId, 'CollToken');
		const needsCollApproval = await needsApproval(
			collToken.address,
			request.account,
			zapper.address,
			request.collateralAmount
		);

		if (needsCollApproval) {
			steps.push({
				id: 'approveColl',
				label: `Approve ${branch.symbol}`,
				execute: async () => {
					return approveToken(
						request.account,
						collToken.address,
						zapper.address,
						request.collateralAmount
					);
				}
			});
		}
	}

	// Open leveraged trove step
	steps.push({
		id: 'openLeveragedTrove',
		label: 'Open Leveraged Position',
		quoteBound: true,
		execute: async () => {
			return executeOpenLeveragedTrove(request);
		}
	});

	return steps;
}

/**
 * Execute the open leveraged trove transaction
 */
async function executeOpenLeveragedTrove(request: OpenLeverageRequest): Promise<`0x${string}`> {
	const isEthBranch = isWethBranch(request.branchId);
	const zapper = getLeverageZapper(request.branchId);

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
			addManager: zapper.address, // Zapper manages the trove
			removeManager: zapper.address,
			receiver: zapper.address
		};

		return sendChecked({
			...zapper,
			account: request.account,
			functionName: 'openLeveragedTroveWithRawETH',
			args: [params],
			value: msgValue
		});
	});
}

/**
 * The flow for opening leveraged position
 */
export const openLeverageFlow = defineFlow<OpenLeverageRequest>({
	title: 'Open Leveraged Position',
	getSteps: getOpenLeverageSteps,
	getSuccessMessage: (request) =>
		`Successfully opened leveraged ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => ({
		path: `multiply/${getBranch(request.branchId).symbol.toLowerCase()}/`,
		label: 'Back to Multiply'
	})
});

// ============================================
// Update Leverage Flow (Lever Up/Down)
// ============================================

/**
 * Build steps for updating leverage (lever up or down)
 */
export async function getUpdateLeverageSteps(
	request: UpdateLeverageRequest
): Promise<TxStepDefinition[]> {
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);
	await assertZapperIsReceiver(request.branchId, BigInt(request.troveId));

	const steps: TxStepDefinition[] = [];

	if (request.direction === 'up') {
		steps.push({
			id: 'leverUpTrove',
			label: 'Increase Leverage',
			quoteBound: true,
			execute: async () => executeLeverUp(request)
		});
	} else {
		steps.push({
			id: 'leverDownTrove',
			label: 'Decrease Leverage',
			quoteBound: true,
			execute: async () => executeLeverDown(request)
		});
	}

	return steps;
}

/**
 * Execute lever up (increase leverage)
 */
async function executeLeverUp(request: LeverUpRequest): Promise<`0x${string}`> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	const params = {
		troveId: troveIdBn,
		flashLoanAmount: request.flashLoanAmount,
		boldAmount: request.boldAmount,
		maxUpfrontFee: request.maxUpfrontFee
	};

	return sendChecked({
		...zapper,
		account: request.account,
		functionName: 'leverUpTrove',
		args: [params]
	});
}

/**
 * Execute lever down (decrease leverage)
 */
async function executeLeverDown(request: LeverDownRequest): Promise<`0x${string}`> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	const params = {
		troveId: troveIdBn,
		flashLoanAmount: request.flashLoanAmount,
		minBoldAmount: request.minBoldAmount
	};

	return sendChecked({
		...zapper,
		account: request.account,
		functionName: 'leverDownTrove',
		args: [params]
	});
}

/**
 * The flow for updating leverage
 */
const leverageAction = (request: UpdateLeverageRequest) =>
	request.direction === 'up' ? 'Increase' : 'Decrease';

export const updateLeverageFlow = defineFlow<UpdateLeverageRequest>({
	title: (request) => `${leverageAction(request)} Leverage`,
	getSteps: getUpdateLeverageSteps,
	getSuccessMessage: (request) =>
		`Successfully ${leverageAction(request).toLowerCase()}d leverage on ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/leverage/', request, 'Back to Position')
});

// ============================================
// Close Leveraged Position Flow
// ============================================

/**
 * Build steps for closing a leveraged position
 */
export async function getCloseLeverageSteps(
	request: CloseLeverageRequest
): Promise<TxStepDefinition[]> {
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);
	await assertZapperIsReceiver(request.branchId, BigInt(request.troveId));

	return [
		{
			id: 'closeLeveragedTrove',
			label: 'Close Leveraged Position',
			quoteBound: true,
			execute: async () => executeCloseLeveragedTrove(request)
		}
	];
}

/**
 * Execute close leveraged trove (selling collateral to repay debt)
 */
async function executeCloseLeveragedTrove(request: CloseLeverageRequest): Promise<`0x${string}`> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	return sendChecked({
		...zapper,
		account: request.account,
		functionName: 'closeTroveFromCollateral',
		args: [troveIdBn, request.flashLoanAmount, request.minCollateralAmount]
	});
}

/**
 * The flow for closing leveraged position
 */
export const closeLeverageFlow = defineFlow<CloseLeverageRequest>({
	title: 'Close Leveraged Position',
	getSteps: getCloseLeverageSteps,
	getSuccessMessage: (request) =>
		`Successfully closed leveraged ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/close/', request, 'Back to Position')
});
