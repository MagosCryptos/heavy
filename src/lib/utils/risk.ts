// Risk assessment utilities for loan positions
// Based on Liquity V2 protocol risk calculations

import {
	getLtv,
	getLiquidationPrice,
	getLeverageFactorFromLtv,
	getLiquidationRisk,
	MAX_LTV_ALLOWED_RATIO,
	type RiskLevel
} from './leverage';

// Re-export for convenience
export { type RiskLevel, getLiquidationRisk, getLiquidationPrice, getLtv, MAX_LTV_ALLOWED_RATIO };

/**
 * Loan status indicating the health of a position
 */
export type LoanStatus = 'healthy' | 'at-risk' | 'liquidatable' | 'underwater' | null;

/**
 * Redemption risk thresholds based on debt positioning
 * - low: More than 60% of total debt is in front (safer from redemption)
 * - medium: Between 5% and 60% of debt in front
 * - high: Less than 5% of debt in front (high redemption risk)
 */
export const REDEMPTION_RISK = {
	medium: 0.05, // 5% of total debt in front
	low: 0.6 // 60% of total debt in front
} as const;

/**
 * Branch CCR (Critical Collateral Ratio) values
 * When system TCR falls below CCR, recovery mode is activated
 */
export const BRANCH_CCR: Record<number, number> = {
	0: 1.5, // ETH: 150%
	1: 1.6, // WSTETH: 160%
	2: 1.6 // RETH: 160%
};

/**
 * Branch MCR (Minimum Collateral Ratio) values
 * Individual troves must maintain CR above MCR to avoid liquidation
 */
export const BRANCH_MCR: Record<number, number> = {
	0: 1.1, // ETH: 110%
	1: 1.2, // WSTETH: 120%
	2: 1.2 // RETH: 120%
};

/**
 * Branch BCR (Batch Collateral Ratio) values
 * A trove in a batch must keep MCR + BCR after every operation: opening into
 * a batch, joining or switching one, and any adjustment while in one
 * (BorrowerOperations.sol:357,1180,1429). It is still liquidated at MCR.
 * Immutable on-chain, like MCR.
 */
export const BRANCH_BCR: Record<number, number> = {
	0: 0.1, // ETH: 10%
	1: 0.1, // WSTETH: 10%
	2: 0.1 // RETH: 10%
};

/**
 * Comprehensive loan details for risk assessment
 */
export interface LoanDetails {
	// Position values
	deposit: number | null;
	debt: number | null;
	collPrice: number | null;
	depositUsd: number | null;
	interestRate: number | null;

	// LTV metrics
	ltv: number | null;
	maxLtv: number;
	maxLtvAllowed: number;

	// Debt limits
	maxDebt: number | null;
	maxDebtAllowed: number | null;

	// Risk indicators
	status: LoanStatus;
	liquidationRisk: RiskLevel | null;
	liquidationPrice: number | null;

	// Leverage
	leverageFactor: number | null;
	depositPreLeverage: number | null;
}

/**
 * Get comprehensive loan details for risk assessment
 */
export function getLoanDetails(
	deposit: number | null,
	debt: number | null,
	interestRate: number | null,
	minCollRatio: number, // e.g., 1.1 for 110%
	collPrice: number | null
): LoanDetails {
	// Calculate max LTV from min collateral ratio
	const maxLtv = 1 / minCollRatio;
	const maxLtvAllowed = maxLtv * MAX_LTV_ALLOWED_RATIO;

	// Calculate deposit value in USD
	const depositUsd = deposit !== null && collPrice !== null ? deposit * collPrice : null;

	// Debt against no collateral can only be liquidated
	const noCollateral = deposit === 0 && debt !== null && debt > 0;

	// Calculate LTV
	let ltv: number | null = null;
	if (debt !== null && depositUsd !== null && depositUsd > 0) {
		ltv = debt / depositUsd;
	} else if (deposit !== null && deposit < 0) {
		ltv = 1; // Underwater if negative deposit
	}

	// Determine loan status
	let status: LoanStatus = null;
	if (noCollateral) {
		status = 'liquidatable';
	} else if (ltv === null) {
		status = null;
	} else if ((deposit !== null && deposit < 0) || ltv > 1) {
		status = 'underwater';
	} else if (ltv > maxLtv) {
		status = 'liquidatable';
	} else if (ltv > maxLtvAllowed) {
		status = 'at-risk';
	} else {
		status = 'healthy';
	}

	// Calculate max debt values
	const maxDebt = depositUsd !== null ? depositUsd * maxLtv : null;
	const maxDebtAllowed = depositUsd !== null && depositUsd > 0 ? depositUsd * maxLtvAllowed : null;

	// Calculate liquidation risk
	const liquidationRisk = noCollateral
		? 'liquidatable'
		: ltv !== null
			? getLiquidationRisk(ltv, maxLtv)
			: null;

	// Calculate leverage factor
	const leverageFactor = ltv !== null ? getLeverageFactorFromLtv(ltv) : null;

	// Calculate pre-leverage deposit
	const depositPreLeverage =
		deposit !== null && leverageFactor !== null && Number.isFinite(leverageFactor)
			? deposit / leverageFactor
			: null;

	// Calculate liquidation price
	const liquidationPrice =
		deposit !== null && debt !== null && deposit > 0
			? getLiquidationPrice(deposit, debt, minCollRatio)
			: null;

	return {
		deposit,
		debt,
		collPrice,
		depositUsd,
		interestRate,
		ltv,
		maxLtv,
		maxLtvAllowed,
		maxDebt,
		maxDebtAllowed,
		status,
		liquidationRisk,
		liquidationPrice,
		leverageFactor,
		depositPreLeverage
	};
}

/**
 * The liquidation risk of a position, on the one scale every page uses: its
 * LTV against the branch's maximum, 1 / MCR. Debt against no collateral is
 * liquidatable. null without a price.
 */
export function getPositionRisk(
	collateral: number,
	debt: number,
	price: number | null,
	branchId: number
): RiskLevel | null {
	if (price === null) return null;
	const value = collateral * price;
	if (!(value > 0)) return debt > 0 ? 'liquidatable' : 'low';
	return getLiquidationRisk(debt / value, 1 / getBranchMCR(branchId));
}

/** What RiskBadge shows; it calls a liquidatable position "critical" */
export type RiskBadgeLevel = 'low' | 'medium' | 'high' | 'critical';

export function toRiskBadgeLevel(risk: RiskLevel): RiskBadgeLevel {
	return risk === 'liquidatable' ? 'critical' : risk;
}

/**
 * Get redemption risk level based on position in the sorted troves list
 *
 * @param debtInFront - Total debt of troves with lower interest rates
 * @param totalDebt - Total system debt
 * @returns Risk level for redemption exposure
 */
export function getRedemptionRisk(debtInFront: number, totalDebt: number): RiskLevel {
	if (totalDebt <= 0) {
		return 'low'; // No debt means no redemption risk
	}

	const debtInFrontRatio = debtInFront / totalDebt;

	if (debtInFrontRatio > REDEMPTION_RISK.low) {
		return 'low';
	}
	if (debtInFrontRatio > REDEMPTION_RISK.medium) {
		return 'medium';
	}
	return 'high';
}

/**
 * Check if system is in recovery mode (TCR below CCR)
 *
 * @param tcr - Total Collateral Ratio of the system (e.g., 1.5 for 150%)
 * @param branchId - Branch index (0=ETH, 1=WSTETH, 2=RETH)
 * @returns True if system is in recovery mode
 */
export function isRecoveryMode(tcr: number, branchId: number): boolean {
	const ccr = BRANCH_CCR[branchId] ?? 1.5;
	return tcr < ccr;
}

/**
 * Get the CCR for a branch
 */
export function getBranchCCR(branchId: number): number {
	return BRANCH_CCR[branchId] ?? 1.5;
}

/**
 * Get the MCR for a branch
 */
export function getBranchMCR(branchId: number): number {
	return BRANCH_MCR[branchId] ?? 1.1;
}

/**
 * The lowest collateral ratio an operation may leave a trove at: the branch
 * MCR, plus BCR for a trove in a batch. Liquidation is at MCR either way.
 */
export function getMinCollateralRatio(branchId: number, inBatch: boolean): number {
	const ratio = getBranchMCR(branchId) + (inBatch ? (BRANCH_BCR[branchId] ?? 0.1) : 0);
	// 1.1 + 0.1 is 1.2000000000000002 in floating point
	return Math.round(ratio * 1000) / 1000;
}

/** Why a batched position below MCR + BCR can't be submitted */
export function batchCollateralRatioMessage(branchId: number): string {
	const percent = Math.round(getMinCollateralRatio(branchId, true) * 100);
	return `Loans in a batch need a collateral ratio of at least ${percent}%.`;
}

/**
 * Calculate how close a position is to liquidation
 * Returns a value between 0 (safe) and 1 (at liquidation threshold)
 */
export function getLiquidationProximity(ltv: number, maxLtv: number): number {
	if (ltv <= 0) return 0;
	if (ltv >= maxLtv) return 1;
	return ltv / maxLtv;
}

/**
 * Calculate the collateral buffer (how much collateral can drop before liquidation)
 *
 * @param currentPrice - Current collateral price
 * @param liquidationPrice - Price at which position gets liquidated
 * @returns Buffer as a percentage (e.g., 0.25 means 25% buffer)
 */
export function getCollateralBuffer(
	currentPrice: number,
	liquidationPrice: number | null
): number | null {
	if (liquidationPrice === null || currentPrice <= 0) return null;
	if (liquidationPrice >= currentPrice) return 0; // Already at or past liquidation
	return (currentPrice - liquidationPrice) / currentPrice;
}

/**
 * Check if a loan is at-risk and requires user acknowledgment
 */
export function requiresRiskAcknowledgment(status: LoanStatus): boolean {
	return status === 'at-risk';
}

/**
 * Format risk level for display
 */
export function formatRiskLevel(risk: RiskLevel | null): string {
	if (risk === null) return 'N/A';
	return risk.charAt(0).toUpperCase() + risk.slice(1);
}

/**
 * Format loan status for display
 */
export function formatLoanStatus(status: LoanStatus): string {
	if (status === null) return 'Unknown';
	if (status === 'at-risk') return 'At Risk';
	return status.charAt(0).toUpperCase() + status.slice(1);
}

/**
 * Get color class for risk level (for UI styling)
 */
export function getRiskColorClass(risk: RiskLevel | null): string {
	switch (risk) {
		case 'low':
			return 'text-positive';
		case 'medium':
			return 'text-warning';
		case 'high':
		case 'liquidatable':
			return 'text-negative';
		default:
			return 'text-muted';
	}
}

/**
 * Get color class for loan status
 */
export function getStatusColorClass(status: LoanStatus): string {
	switch (status) {
		case 'healthy':
			return 'text-positive';
		case 'at-risk':
			return 'text-warning';
		case 'liquidatable':
		case 'underwater':
			return 'text-negative';
		default:
			return 'text-muted';
	}
}
