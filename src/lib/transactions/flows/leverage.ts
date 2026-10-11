// Leverage position flows (open, update, close)

import { zeroAddress, maxUint256 } from 'viem';
import { getBranchContract, getBranch, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import { LeverageLSTZapper } from '#lib/abi/index.js';
import type { BranchId } from '#lib/types/index.js';
import { getTroveOperationHints } from '../hints';
import { needsApproval, approveToken } from '../approvals';
import { withOwnerIndexRetry } from '../retry';
import { findFreeOwnerIndex } from '../ownerIndex';
import {
	assertTroveOwner,
	isZapperTroveReceiver,
	NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE
} from '../troveData';
import { ETH_GAS_COMPENSATION } from '../constants';
import type {
	OpenLeverageRequest,
	UpdateLeverageRequest,
	CloseLeverageRequest,
	TxStepDefinition,
	TxFlowLink
} from '../types';
import { loanLink } from '../links';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * Get the appropriate leverage zapper for a branch
 * - Branch 0 (ETH): LeverageWETHZapper
 * - Branch 1, 2 (LSTs): LeverageLSTZapper
 */
function getLeverageZapper(branchId: BranchId) {
	const branch = getBranch(branchId);
	const isEthBranch = branch.symbol === 'ETH';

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
	const isEthBranch = branch.symbol === 'ETH';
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
	const branch = getBranch(request.branchId);
	const isEthBranch = branch.symbol === 'ETH';
	const zapper = getLeverageZapper(request.branchId);

	// Get hints for the interest rate position
	const { upperHint, lowerHint } = await getTroveOperationHints(
		request.branchId,
		request.interestRate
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
			// Pinned: see assertExecutionContext in context.svelte.ts
			chainId: CHAIN_CONFIG.id,
			account: request.account,
			functionName: 'openLeveragedTroveWithRawETH',
			args: [params],
			value: msgValue
		});
	});
}

/**
 * Get flow definition for opening leveraged position
 */
export function getOpenLeverageFlowDefinition(request: OpenLeverageRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';

	return {
		title: 'Open Leveraged Position',
		getSteps: () => getOpenLeverageSteps(request),
		getSuccessMessage: () => `Successfully opened leveraged ${collSymbol} position`,
		getBackLink: (): TxFlowLink => ({
			path: `multiply/${collSymbol.toLowerCase()}/`,
			label: 'Back to Multiply'
		}),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}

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
			execute: async () => executeLeverUp(request)
		});
	} else {
		steps.push({
			id: 'leverDownTrove',
			label: 'Decrease Leverage',
			execute: async () => executeLeverDown(request)
		});
	}

	return steps;
}

/**
 * Execute lever up (increase leverage)
 */
async function executeLeverUp(request: UpdateLeverageRequest): Promise<`0x${string}`> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	const params = {
		troveId: troveIdBn,
		flashLoanAmount: request.flashLoanAmount,
		boldAmount: request.boldAmount || 0n,
		// Lever-up always increases debt and so incurs an upfront fee; a 0
		// cap would revert with UpfrontFeeTooHigh. Default to no cap (matches
		// the adjust flow, which passes maxUint256) when the caller omits it.
		maxUpfrontFee: request.maxUpfrontFee ?? maxUint256
	};

	return sendChecked({
		...zapper,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'leverUpTrove',
		args: [params]
	});
}

/**
 * Execute lever down (decrease leverage)
 */
async function executeLeverDown(request: UpdateLeverageRequest): Promise<`0x${string}`> {
	const zapper = getLeverageZapper(request.branchId);
	const troveIdBn = BigInt(request.troveId);

	const params = {
		troveId: troveIdBn,
		flashLoanAmount: request.flashLoanAmount,
		minBoldAmount: request.minBoldAmount || 0n
	};

	return sendChecked({
		...zapper,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'leverDownTrove',
		args: [params]
	});
}

/**
 * Get flow definition for updating leverage
 */
export function getUpdateLeverageFlowDefinition(request: UpdateLeverageRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';
	const action = request.direction === 'up' ? 'Increase' : 'Decrease';

	return {
		title: `${action} Leverage`,
		getSteps: () => getUpdateLeverageSteps(request),
		getSuccessMessage: () =>
			`Successfully ${action.toLowerCase()}d leverage on ${collSymbol} position`,
		getBackLink: (): TxFlowLink => loanLink('loan/leverage/', request, 'Back to Position'),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}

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
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'closeTroveFromCollateral',
		args: [troveIdBn, request.flashLoanAmount, request.minCollateralAmount]
	});
}

/**
 * Get flow definition for closing leveraged position
 */
export function getCloseLeverageFlowDefinition(request: CloseLeverageRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';

	return {
		title: 'Close Leveraged Position',
		getSteps: () => getCloseLeverageSteps(request),
		getSuccessMessage: () => `Successfully closed leveraged ${collSymbol} position`,
		getBackLink: (): TxFlowLink => loanLink('loan/close/', request, 'Back to Position'),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
