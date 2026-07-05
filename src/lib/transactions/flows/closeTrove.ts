// Close Trove flow - repay all debt and withdraw collateral

import { writeContract, readContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract, getProtocolContract } from '$lib/web3';
import { needsApproval, approveBold } from '../approvals';
import type { CloseTroveRequest, TxStepDefinition } from '../types';
import type { Address } from '$lib/types';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * Build steps for closing a trove
 */
export async function getCloseTroveSteps(request: CloseTroveRequest): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Get the current debt to approve
	const troveManager = getBranchContract(request.branchId, 'TroveManager');
	const troveIdBn = BigInt(request.troveId);

	const troveData = await readContract(wagmiConfig, {
		...troveManager,
		functionName: 'Troves',
		args: [troveIdBn]
	});

	// Troves returns: [debt, coll, stake, status, arrayIndex, lastDebtUpdateTime, lastInterestRateAdjTime, annualInterestRate, interestBatchManager, batchDebtShares]
	const data = troveData as unknown as readonly [bigint, bigint, bigint, number, bigint, bigint, bigint, bigint, `0x${string}`, bigint];
	const debt = data[0]; // Debt is at index 0

	// The contract that pulls BOLD to repay is the spender that must be
	// approved: the zapper on the ETH branch (closeTroveToRawETH), otherwise
	// BorrowerOperations. Approving the wrong one makes the close revert.
	const boldToken = getProtocolContract('BoldToken');
	const spender =
		request.branchId === 0
			? getBranchContract(request.branchId, 'LeverageWETHZapper').address
			: getBranchContract(request.branchId, 'BorrowerOperations').address;

	const needsBold = await needsApproval(boldToken.address, request.account, spender, debt);

	if (needsBold) {
		steps.push({
			id: 'approveBold',
			label: 'Approve BOLD',
			execute: async () => {
				return approveBold(spender, debt);
			}
		});
	}

	// Close trove step
	steps.push({
		id: 'closeTrove',
		label: 'Close Position',
		execute: async () => {
			return executeCloseTrove(request);
		}
	});

	return steps;
}

/**
 * Execute the close trove transaction
 */
async function executeCloseTrove(request: CloseTroveRequest): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveIdBn = BigInt(request.troveId);

	// For ETH branch, use Zapper to receive raw ETH
	if (request.branchId === 0) {
		const zapper = getBranchContract(request.branchId, 'LeverageWETHZapper');

		return writeContract(wagmiConfig, {
			...zapper,
			functionName: 'closeTroveToRawETH',
			args: [troveIdBn]
		});
	}

	// Standard close through BorrowerOperations
	return writeContract(wagmiConfig, {
		...borrowerOps,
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
		getBackLink: () => ({ path: '/loan', label: 'Back to Loan' }),
		getSuccessLink: () => ({ path: '/', label: 'View Dashboard' })
	};
}
