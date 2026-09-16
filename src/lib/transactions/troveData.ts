// Trove data utilities
// Fetch latest trove data including accrued interest from TroveManager

import { readContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract } from '$lib/web3';
import type { BranchId } from '$lib/types';

/**
 * Latest trove data from TroveManager.getLatestTroveData
 */
export interface LatestTroveData {
	entireDebt: bigint;
	entireColl: bigint;
	redistBoldDebtGain: bigint;
	redistCollGain: bigint;
	accruedInterest: bigint;
	recordedDebt: bigint;
	annualInterestRate: bigint;
	weightedRecordedDebt: bigint;
	accruedBatchManagementFee: bigint;
	lastInterestRateAdjTime: bigint;
}

/**
 * Get the latest trove data including accrued interest
 * This provides real-time debt information including interest that has accrued since last update
 */
export async function getLatestTroveData(
	branchId: BranchId,
	troveId: bigint
): Promise<LatestTroveData> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const result = await readContract(wagmiConfig, {
		...troveManager,
		functionName: 'getLatestTroveData',
		args: [troveId]
	});

	// The result is a tuple matching LatestTroveData structure
	return {
		entireDebt: result.entireDebt,
		entireColl: result.entireColl,
		redistBoldDebtGain: result.redistBoldDebtGain,
		redistCollGain: result.redistCollGain,
		accruedInterest: result.accruedInterest,
		recordedDebt: result.recordedDebt,
		annualInterestRate: result.annualInterestRate,
		weightedRecordedDebt: result.weightedRecordedDebt,
		accruedBatchManagementFee: result.accruedBatchManagementFee,
		lastInterestRateAdjTime: result.lastInterestRateAdjTime
	};
}

/**
 * TroveManager.Status enum (ITroveManager.sol):
 *   0 nonExistent, 1 active, 2 closedByOwner, 3 closedByLiquidation, 4 zombie
 */
export const TROVE_STATUS_ZOMBIE = 4;

/**
 * Whether a trove is in the on-chain `zombie` state.
 *
 * A redemption that takes a trove's debt under MIN_DEBT leaves it zombie. In
 * that state BorrowerOperations.adjustTrove and adjustTroveInterestRate both
 * revert (`_requireTroveIsActive`); only adjustZombieTrove works. The subgraph
 * has no zombie state at all, so this can only come from the chain.
 */
export async function getTroveIsZombie(branchId: BranchId, troveId: bigint): Promise<boolean> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const status = await readContract(wagmiConfig, {
		...troveManager,
		functionName: 'getTroveStatus',
		args: [troveId]
	});

	return Number(status) === TROVE_STATUS_ZOMBIE;
}

/**
 * Calculate yearly interest projection based on current debt and rate
 * @param debt - Current debt in BOLD (wei, 18 decimals)
 * @param annualRate - Annual interest rate (wei, 18 decimals, e.g., 0.05e18 = 5%)
 * @returns Projected yearly interest in BOLD (wei)
 */
export function calculateYearlyInterest(debt: bigint, annualRate: bigint): bigint {
	// interest = debt * rate / 1e18
	return (debt * annualRate) / BigInt(1e18);
}

/**
 * Format accrued interest as human-readable string
 * @param interest - Interest in BOLD (wei, 18 decimals)
 * @returns Formatted string (e.g., "12.5 BOLD")
 */
export function formatAccruedInterest(interest: bigint): string {
	const amount = Number(interest) / 1e18;
	if (amount >= 1) {
		return `${amount.toFixed(2)} BOLD`;
	}
	if (amount >= 0.01) {
		return `${amount.toFixed(4)} BOLD`;
	}
	return `${amount.toFixed(6)} BOLD`;
}
