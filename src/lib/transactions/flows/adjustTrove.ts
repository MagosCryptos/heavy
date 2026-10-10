// Adjust Trove flow - modify collateral and/or debt

import { writeContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import {
	needsCollateralApproval,
	approveCollateralForBorrowing,
	needsBoldApproval,
	approveBoldForRepayment,
	needsBoldApprovalForZapper,
	approveBoldForZapper
} from '../approvals';
import { assertTroveOwner, getLatestTroveData, getTroveIsZombie } from '../troveData';
import { getTroveOperationHints } from '../hints';
import type { AdjustTroveRequest, TxStepDefinition, TxFlowLink } from '../types';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * The ETH branch always routes through the WETH zapper.
 *
 * Its collateral token is WETH, so a direct BorrowerOperations call pays a
 * collateral withdrawal out in WETH while every label in the UI says ETH. The
 * zapper wraps on the way in and unwraps on the way out, which is the only way
 * the user gets back what the form promised.
 */
function usesZapper(branchId: number): boolean {
	return branchId === 0;
}

/**
 * Build steps for adjusting a trove
 */
export async function getAdjustTroveSteps(
	request: AdjustTroveRequest
): Promise<TxStepDefinition[]> {
	// The troveId comes from whatever the loan page had on screen; the signer is
	// whoever is connected now. Nothing downstream re-checks that they belong
	// together, and adding collateral or repaying is permitted to any caller.
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);

	const steps: TxStepDefinition[] = [];
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';
	const isAddingCollateral = request.collateralChange > 0n;
	const isRepayingDebt = request.debtChange < 0n;
	const viaZapper = usesZapper(request.branchId);

	// LST collateral is pulled by BorrowerOperations, which this branch calls
	// directly, so the allowance targets BorrowerOperations.
	if (!viaZapper && isAddingCollateral) {
		const needsApproval = await needsCollateralApproval(
			request.branchId,
			request.account,
			request.collateralChange
		);

		if (needsApproval) {
			steps.push({
				id: 'approveCollateral',
				label: `Approve ${collSymbol}`,
				execute: async () => {
					return approveCollateralForBorrowing(
						request.account,
						request.branchId,
						request.collateralChange
					);
				}
			});
		}
	}

	// A repayment is pulled via transferFrom by whichever contract this flow
	// calls, so that contract is the spender that must be approved: the zapper
	// on the ETH branch, BorrowerOperations elsewhere. Approving the other one
	// makes the adjustment revert.
	if (isRepayingDebt) {
		const repayAmount = -request.debtChange; // Convert negative to positive

		const needsApproval = viaZapper
			? await needsBoldApprovalForZapper(request.branchId, request.account, repayAmount)
			: await needsBoldApproval(request.branchId, request.account, repayAmount);

		if (needsApproval) {
			steps.push({
				id: 'approveBold',
				label: 'Approve BOLD',
				execute: async () => {
					return viaZapper
						? approveBoldForZapper(request.account, request.branchId, repayAmount)
						: approveBoldForRepayment(request.account, request.branchId, repayAmount);
				}
			});
		}
	}

	// Adjust trove step
	steps.push({
		id: 'adjustTrove',
		label: getAdjustLabel(request),
		execute: async () => {
			return executeAdjustTrove(request);
		}
	});

	return steps;
}

/**
 * Get a human-readable label for the adjust operation
 */
function getAdjustLabel(request: AdjustTroveRequest): string {
	const isAddingCollateral = request.collateralChange > 0n;
	const isWithdrawingCollateral = request.collateralChange < 0n;
	const isBorrowing = request.debtChange > 0n;
	const isRepaying = request.debtChange < 0n;

	if (isAddingCollateral && isBorrowing) return 'Deposit & Borrow';
	if (isAddingCollateral && isRepaying) return 'Deposit & Repay';
	if (isWithdrawingCollateral && isBorrowing) return 'Withdraw & Borrow';
	if (isWithdrawingCollateral && isRepaying) return 'Withdraw & Repay';
	if (isAddingCollateral) return 'Deposit Collateral';
	if (isWithdrawingCollateral) return 'Withdraw Collateral';
	if (isBorrowing) return 'Borrow More';
	if (isRepaying) return 'Repay Debt';
	return 'Adjust Position';
}

/**
 * Execute the adjust trove transaction.
 *
 * Zombie state is read here rather than taken from the request: a redemption
 * can turn a trove zombie between the form rendering and the user signing, and
 * the two entrypoints are mutually exclusive on-chain — `adjustTrove` reverts
 * `TroveNotActive` on a zombie, `adjustZombieTrove` reverts `TroveNotZombie`
 * on a live one.
 */
async function executeAdjustTrove(request: AdjustTroveRequest): Promise<`0x${string}`> {
	const troveIdBn = BigInt(request.troveId);

	const isCollIncrease = request.collateralChange > 0n;
	const isDebtIncrease = request.debtChange > 0n;
	const collChange = isCollIncrease ? request.collateralChange : -request.collateralChange;
	const debtChange = isDebtIncrease ? request.debtChange : -request.debtChange;

	const isZombie = await getTroveIsZombie(request.branchId, troveIdBn);

	// A zombie trove was removed from SortedTroves when a redemption emptied it,
	// so re-entry needs hints for its insertion position. Its rate comes from the
	// chain (already the batch rate for a delegated trove).
	let upperHint = 0n;
	let lowerHint = 0n;
	if (isZombie) {
		const { annualInterestRate } = await getLatestTroveData(request.branchId, troveIdBn);
		const hints = await getTroveOperationHints(request.branchId, annualInterestRate);
		upperHint = hints.upperHint;
		lowerHint = hints.lowerHint;
	}

	if (usesZapper(request.branchId)) {
		const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');
		// Raw ETH only funds a deposit; a withdrawal sends nothing and is paid
		// back out as unwrapped ETH by the zapper.
		const value = isCollIncrease ? collChange : 0n;

		if (isZombie) {
			return writeContract(wagmiConfig, {
				...zapper,
				// Pinned: see assertExecutionContext in context.svelte.ts
				chainId: CHAIN_CONFIG.id,
				account: request.account,
				functionName: 'adjustZombieTroveWithRawETH',
				args: [
					troveIdBn,
					collChange,
					isCollIncrease,
					debtChange,
					isDebtIncrease,
					upperHint,
					lowerHint,
					request.maxUpfrontFee
				],
				value
			});
		}

		return writeContract(wagmiConfig, {
			...zapper,
			// Pinned: see assertExecutionContext in context.svelte.ts
			chainId: CHAIN_CONFIG.id,
			account: request.account,
			functionName: 'adjustTroveWithRawETH',
			args: [
				troveIdBn,
				collChange,
				isCollIncrease,
				debtChange,
				isDebtIncrease,
				request.maxUpfrontFee
			],
			value
		});
	}

	// LST branches: BorrowerOperations directly. The owner is the caller, so
	// funds are paid to the owner and no zapper wrapping is involved.
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');

	if (isZombie) {
		return writeContract(wagmiConfig, {
			...borrowerOps,
			// Pinned: see assertExecutionContext in context.svelte.ts
			chainId: CHAIN_CONFIG.id,
			account: request.account,
			functionName: 'adjustZombieTrove',
			args: [
				troveIdBn,
				collChange,
				isCollIncrease,
				debtChange,
				isDebtIncrease,
				upperHint,
				lowerHint,
				request.maxUpfrontFee
			]
		});
	}

	return writeContract(wagmiConfig, {
		...borrowerOps,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'adjustTrove',
		args: [troveIdBn, collChange, isCollIncrease, debtChange, isDebtIncrease, request.maxUpfrontFee]
	});
}

/**
 * Get flow definition for adjusting a trove
 */
export function getAdjustTroveFlowDefinition(request: AdjustTroveRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';

	return {
		title: 'Adjust Position',
		getSteps: () => getAdjustTroveSteps(request),
		getSuccessMessage: () => `Successfully adjusted your ${collSymbol} position`,
		getBackLink: (): TxFlowLink => ({ path: 'loan/', label: 'Back to Loan' }),
		getSuccessLink: (): TxFlowLink => ({ path: '/', label: 'View Dashboard' })
	};
}
