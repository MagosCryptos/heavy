// Adjust Trove recipe - modify collateral and/or debt

import { getBranchContract, getProtocolContract } from '#lib/internals/web3/index.js';
import { getBranch, isWethBranch } from '#lib/internals/web3/env.js';
import { approvalSteps } from './approvals.js';
import {
	getLatestTroveData,
	getTroveIsZombie,
	isZapperTroveReceiver,
	mayZapperPayIn,
	NOT_ZAPPER_RECEIVER_ADD_AND_BORROW_MESSAGE,
	ZAPPER_MAY_NOT_PAY_IN_MESSAGE
} from '#lib/internals/troves/troveData.js';
import { getTroveOperationHints } from '#lib/internals/troves/hints.js';
import { defineRecipe } from './defineRecipe.js';
import type { AdjustTroveRequest } from './types.js';
import {
	type WriteContract,
	type WalletAnswer,
	type Web3FlowStepOptions
} from '#lib/web3state/index.js';
import { loanLink } from './links.js';

/**
 * Whether this change goes through the WETH zapper.
 *
 * The ETH branch's collateral token is WETH. The zapper wraps raw ETH on the
 * way in and unwraps it on the way out, so the user deals in ETH as the form
 * says. But a change that pays out (withdrawing collateral or borrowing) only
 * works through the zapper when the zapper is the trove's receiver, which it
 * is for troves it opened. A trove opened directly on BorrowerOperations gets
 * such a change from BorrowerOperations instead, and its collateral comes
 * back as WETH. Adding ETH while borrowing can't be done that way: the
 * contract would pull WETH, not ETH. Neither can adding ETH alone, or beside a
 * repayment, where the trove names an add manager that is not the zapper. A
 * repayment with no collateral moved goes to BorrowerOperations for every
 * trove.
 */
async function routesThroughZapper(request: AdjustTroveRequest): Promise<boolean> {
	if (!isWethBranch(request.branchId)) return false;

	// A repayment alone moves no ETH, so it needs no wrapping, and sent to
	// BorrowerOperations it needs no allowance either: the BOLD is burnt from
	// the caller, and the owner may always call, whoever opened the trove.
	// Through the zapper it took an approval first, one transaction more.
	if (request.collateralChange === 0n && request.debtChange < 0n) return false;

	const troveId = BigInt(request.troveId);
	const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper').address;
	const paysOut = request.collateralChange < 0n || request.debtChange > 0n;
	if (!paysOut) {
		if (await mayZapperPayIn(request.branchId, troveId, zapper)) return true;
		throw new Error(ZAPPER_MAY_NOT_PAY_IN_MESSAGE);
	}

	if (await isZapperTroveReceiver(request.branchId, troveId, zapper)) return true;
	if (request.collateralChange > 0n) {
		throw new Error(NOT_ZAPPER_RECEIVER_ADD_AND_BORROW_MESSAGE);
	}
	return false;
}

/**
 * Build steps for adjusting a trove
 */
export async function getAdjustTroveSteps(
	request: AdjustTroveRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];
	const collSymbol = getBranch(request.branchId).symbol;
	const isAddingCollateral = request.collateralChange > 0n;
	const isRepayingDebt = request.debtChange < 0n;
	const viaZapper = await routesThroughZapper(request);

	// LST collateral is pulled by BorrowerOperations, which this branch calls
	// directly, so the allowance targets BorrowerOperations.
	if (!viaZapper && isAddingCollateral) {
		steps.push(
			...(await approvalSteps({
				id: 'approveCollateral',
				label: `Approve ${collSymbol}`,
				token: getBranchContract(request.branchId, 'CollToken').address,
				account: request.account,
				spender: getBranchContract(request.branchId, 'BorrowerOperations').address,
				amount: request.collateralChange
			}))
		);
	}

	// Only the zapper pulls a repayment, with transferFrom, so only the zapper
	// needs an allowance. BorrowerOperations burns the BOLD from the caller
	// (BorrowerOperations.sol:1285), which needs none.
	if (viaZapper && isRepayingDebt) {
		const repayAmount = -request.debtChange; // Convert negative to positive

		steps.push(
			...(await approvalSteps({
				id: 'approveBold',
				label: 'Approve BOLD',
				token: getProtocolContract('BoldToken').address,
				account: request.account,
				spender: getBranchContract(request.branchId, 'LeverageWETHZapper').address,
				amount: repayAmount
			}))
		);
	}

	// Adjust trove step
	// Off the zapper, the ETH branch pays collateral out as WETH
	const paysWeth = isWethBranch(request.branchId) && !viaZapper && request.collateralChange < 0n;

	steps.push({
		id: 'adjustTrove',
		label: paysWeth ? `${getAdjustLabel(request)} (as WETH)` : getAdjustLabel(request),
		send: (writeContract) => executeAdjustTrove(writeContract, request, viaZapper)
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
async function executeAdjustTrove(
	writeContract: WriteContract,
	request: AdjustTroveRequest,
	viaZapper: boolean
): Promise<WalletAnswer> {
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

	if (viaZapper) {
		const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');
		// Raw ETH only funds a deposit; a withdrawal sends nothing and is paid
		// back out as unwrapped ETH by the zapper.
		const value = isCollIncrease ? collChange : 0n;

		if (isZombie) {
			return writeContract({
				...zapper,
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

		return writeContract({
			...zapper,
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

	// LST branches, and ETH-branch troves the zapper can't pay out from:
	// BorrowerOperations directly. The owner is the caller, so funds are paid
	// to the owner and no zapper wrapping is involved.
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');

	if (isZombie) {
		return writeContract({
			...borrowerOps,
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

	return writeContract({
		...borrowerOps,
		account: request.account,
		functionName: 'adjustTrove',
		args: [troveIdBn, collChange, isCollIncrease, debtChange, isDebtIncrease, request.maxUpfrontFee]
	});
}

/**
 * The recipe for adjusting a trove
 */
export const adjustTroveRecipe = defineRecipe<AdjustTroveRequest>({
	title: 'Adjust Position',
	ownTrove: true,
	invalidates: ['balances', 'loans', 'branches'],
	getSteps: getAdjustTroveSteps,
	getSuccessMessage: (request) =>
		`Successfully adjusted your ${getBranch(request.branchId).symbol} position`,
	getBackLink: (request) => loanLink('loan/colldebt/', request, 'Back to Loan')
});
