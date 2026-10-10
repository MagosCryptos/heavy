import { describe, it, expect } from 'vitest';
import {
	getLoanDetails,
	getRedemptionRisk,
	isRecoveryMode,
	getBranchCCR,
	getBranchMCR,
	getMinCollateralRatio,
	batchCollateralRatioMessage,
	getPositionRisk,
	toRiskBadgeLevel,
	getLiquidationProximity,
	getCollateralBuffer,
	requiresRiskAcknowledgment,
	formatRiskLevel,
	formatLoanStatus,
	getRiskColorClass,
	getStatusColorClass,
	REDEMPTION_RISK,
	BRANCH_CCR,
	BRANCH_MCR,
	type LoanStatus,
	type RiskLevel
} from '#lib/utils/risk.js';

describe('Risk Utilities', () => {
	describe('getLoanDetails', () => {
		const minCollRatio = 1.1; // 110% for ETH
		const collPrice = 3000; // $3000 per ETH

		it('returns healthy status for safe position', () => {
			const deposit = 10; // 10 ETH
			const debt = 10000; // $10,000 BOLD = ~33% LTV
			const details = getLoanDetails(deposit, debt, 0.05, minCollRatio, collPrice);

			expect(details.status).toBe('healthy');
			expect(details.ltv).toBeCloseTo(0.333, 2); // ~33% LTV
			expect(details.liquidationRisk).toBe('low');
		});

		it('returns at-risk status when approaching max LTV', () => {
			const deposit = 10; // 10 ETH = $30,000
			// maxLTV = 1/1.1 = ~90.9%, maxLTVAllowed = 90.9% * 0.9167 = ~83.3%
			// debt/depositUsd > 83.3% triggers at-risk
			const debt = 26000; // ~86.7% LTV
			const details = getLoanDetails(deposit, debt, 0.05, minCollRatio, collPrice);

			expect(details.status).toBe('at-risk');
			expect(details.liquidationRisk).toBe('high');
		});

		it('returns liquidatable status when above max LTV', () => {
			const deposit = 10; // 10 ETH = $30,000
			const debt = 28000; // ~93.3% LTV, above maxLTV (90.9%)
			const details = getLoanDetails(deposit, debt, 0.05, minCollRatio, collPrice);

			expect(details.status).toBe('liquidatable');
			expect(details.liquidationRisk).toBe('liquidatable');
		});

		it('returns underwater status when LTV > 100%', () => {
			const deposit = 10; // 10 ETH = $30,000
			const debt = 35000; // 116.7% LTV
			const details = getLoanDetails(deposit, debt, 0.05, minCollRatio, collPrice);

			expect(details.status).toBe('underwater');
		});

		it('calculates liquidation price correctly', () => {
			const deposit = 10; // 10 ETH
			const debt = 20000; // $20,000 BOLD
			const details = getLoanDetails(deposit, debt, 0.05, minCollRatio, collPrice);

			// liquidationPrice = (debt * minCollRatio) / deposit
			// = (20000 * 1.1) / 10 = $2,200
			expect(details.liquidationPrice).toBeCloseTo(2200, 0);
		});

		it('calculates max debt correctly', () => {
			const deposit = 10; // 10 ETH = $30,000
			const details = getLoanDetails(deposit, 0, 0.05, minCollRatio, collPrice);

			// maxDebt = depositUsd * maxLTV = 30000 * (1/1.1) = ~27,272.73
			expect(details.maxDebt).toBeCloseTo(27272.73, 0);
		});

		it('calculates leverage factor correctly', () => {
			const deposit = 10; // 10 ETH = $30,000
			const debt = 15000; // 50% LTV
			const details = getLoanDetails(deposit, debt, 0.05, minCollRatio, collPrice);

			// leverageFactor = 1 / (1 - LTV) = 1 / (1 - 0.5) = 2
			expect(details.leverageFactor).toBeCloseTo(2, 2);
		});

		it('handles null inputs', () => {
			const details = getLoanDetails(null, null, null, minCollRatio, null);

			expect(details.status).toBeNull();
			expect(details.ltv).toBeNull();
			expect(details.liquidationRisk).toBeNull();
			expect(details.liquidationPrice).toBeNull();
		});

		// Debt against no collateral read as no status at all, and the pages
		// previewed it as "LTV 0%, Low"
		it('treats debt against zero collateral as liquidatable', () => {
			const details = getLoanDetails(0, 1000, 0.05, minCollRatio, collPrice);

			expect(details.ltv).toBeNull();
			expect(details.status).toBe('liquidatable');
			expect(details.liquidationRisk).toBe('liquidatable');
		});

		it('has nothing to assess with zero collateral and no debt', () => {
			const details = getLoanDetails(0, 0, 0.05, minCollRatio, collPrice);

			expect(details.status).toBeNull();
		});

		it('handles negative deposit', () => {
			const details = getLoanDetails(-1, 1000, 0.05, minCollRatio, collPrice);

			expect(details.status).toBe('underwater');
		});
	});

	describe('getRedemptionRisk', () => {
		it('returns low risk when large debt buffer in front', () => {
			const debtInFront = 700000; // 70% of total in front
			const totalDebt = 1000000;

			expect(getRedemptionRisk(debtInFront, totalDebt)).toBe('low');
		});

		it('returns medium risk for moderate debt buffer', () => {
			const debtInFront = 200000; // 20% of total in front
			const totalDebt = 1000000;

			expect(getRedemptionRisk(debtInFront, totalDebt)).toBe('medium');
		});

		it('returns high risk when small debt buffer in front', () => {
			const debtInFront = 30000; // 3% of total in front
			const totalDebt = 1000000;

			expect(getRedemptionRisk(debtInFront, totalDebt)).toBe('high');
		});

		it('returns low risk when no debt', () => {
			expect(getRedemptionRisk(0, 0)).toBe('low');
		});

		it('uses correct thresholds', () => {
			const totalDebt = 1000000;

			// Exactly at 60% threshold
			expect(getRedemptionRisk(600001, totalDebt)).toBe('low');
			expect(getRedemptionRisk(599999, totalDebt)).toBe('medium');

			// Exactly at 5% threshold
			expect(getRedemptionRisk(50001, totalDebt)).toBe('medium');
			expect(getRedemptionRisk(49999, totalDebt)).toBe('high');
		});
	});

	describe('isRecoveryMode', () => {
		it('returns false when TCR above CCR', () => {
			expect(isRecoveryMode(1.6, 0)).toBe(false); // ETH CCR is 150%
			expect(isRecoveryMode(1.7, 1)).toBe(false); // WSTETH CCR is 160%
		});

		it('returns true when TCR below CCR', () => {
			expect(isRecoveryMode(1.4, 0)).toBe(true); // ETH CCR is 150%
			expect(isRecoveryMode(1.55, 1)).toBe(true); // WSTETH CCR is 160%
		});

		it('returns true exactly at CCR', () => {
			// TCR at CCR is considered recovery mode
			expect(isRecoveryMode(1.49, 0)).toBe(true);
		});
	});

	describe('getBranchCCR', () => {
		it('returns correct CCR for each branch', () => {
			expect(getBranchCCR(0)).toBe(1.5); // ETH: 150%
			expect(getBranchCCR(1)).toBe(1.6); // WSTETH: 160%
			expect(getBranchCCR(2)).toBe(1.6); // RETH: 160%
		});

		it('returns default for unknown branch', () => {
			expect(getBranchCCR(99)).toBe(1.5);
		});
	});

	describe('getBranchMCR', () => {
		it('returns correct MCR for each branch', () => {
			expect(getBranchMCR(0)).toBe(1.1); // ETH: 110%
			expect(getBranchMCR(1)).toBe(1.2); // WSTETH: 120%
			expect(getBranchMCR(2)).toBe(1.2); // RETH: 120%
		});

		it('returns default for unknown branch', () => {
			expect(getBranchMCR(99)).toBe(1.1);
		});
	});

	// BorrowerOperations.BCR() is 0.1 on all three branches (read 2026-10-10)
	describe('getMinCollateralRatio', () => {
		it('is MCR outside a batch and MCR + 10% in one', () => {
			expect(getMinCollateralRatio(0, false)).toBe(1.1);
			expect(getMinCollateralRatio(0, true)).toBe(1.2);
			expect(getMinCollateralRatio(1, true)).toBe(1.3);
			expect(getMinCollateralRatio(2, true)).toBe(1.3);
		});

		it('says what a batch needs', () => {
			expect(batchCollateralRatioMessage(0)).toBe(
				'Loans in a batch need a collateral ratio of at least 120%.'
			);
			expect(batchCollateralRatioMessage(1)).toContain('130%');
		});
	});

	// One scale for every page: LTV against 1 / MCR. The pages had a fixed
	// 50/70/85 scale, under which a liquidatable LST trove read "High" and an
	// ETH trove 2.8 points short of liquidation read "Critical".
	describe('getPositionRisk', () => {
		it('rates the LTV against the branch maximum', () => {
			// wstETH liquidates past 83.3% LTV
			expect(getPositionRisk(5, 8500, 2020, 1)).toBe('liquidatable'); // 84.2%
			expect(getPositionRisk(5, 8500, 2100, 1)).toBe('high'); // 81.0%
			// ETH liquidates past 90.9%
			expect(getPositionRisk(5, 8500, 1930, 0)).toBe('high'); // 88.1%
			expect(getPositionRisk(5, 8500, 4000, 0)).toBe('low'); // 42.5%
		});

		it('calls debt against no collateral liquidatable', () => {
			expect(getPositionRisk(0, 2000, 2000, 0)).toBe('liquidatable');
			expect(getPositionRisk(0, 0, 2000, 0)).toBe('low');
		});

		it('is unknown without a price', () => {
			expect(getPositionRisk(5, 8500, null, 0)).toBeNull();
		});

		it("shows liquidatable as the badge's critical", () => {
			expect(toRiskBadgeLevel('liquidatable')).toBe('critical');
			expect(toRiskBadgeLevel('high')).toBe('high');
		});
	});

	describe('getLiquidationProximity', () => {
		it('returns 0 for safe position', () => {
			expect(getLiquidationProximity(0, 0.9)).toBe(0);
		});

		it('returns 1 at liquidation threshold', () => {
			expect(getLiquidationProximity(0.9, 0.9)).toBe(1);
		});

		it('returns proportional value', () => {
			expect(getLiquidationProximity(0.45, 0.9)).toBeCloseTo(0.5, 2);
		});

		it('caps at 1 when above max', () => {
			expect(getLiquidationProximity(1.0, 0.9)).toBe(1);
		});
	});

	describe('getCollateralBuffer', () => {
		it('calculates buffer correctly', () => {
			const currentPrice = 3000;
			const liquidationPrice = 2250;
			// Buffer = (3000 - 2250) / 3000 = 0.25 (25%)
			expect(getCollateralBuffer(currentPrice, liquidationPrice)).toBeCloseTo(0.25, 2);
		});

		it('returns 0 when at liquidation price', () => {
			expect(getCollateralBuffer(2000, 2000)).toBe(0);
		});

		it('returns 0 when below liquidation price', () => {
			expect(getCollateralBuffer(2000, 2500)).toBe(0);
		});

		it('returns null for null liquidation price', () => {
			expect(getCollateralBuffer(3000, null)).toBeNull();
		});

		it('returns null for zero current price', () => {
			expect(getCollateralBuffer(0, 2000)).toBeNull();
		});
	});

	describe('requiresRiskAcknowledgment', () => {
		it('returns true for at-risk status', () => {
			expect(requiresRiskAcknowledgment('at-risk')).toBe(true);
		});

		it('returns false for other statuses', () => {
			expect(requiresRiskAcknowledgment('healthy')).toBe(false);
			expect(requiresRiskAcknowledgment('liquidatable')).toBe(false);
			expect(requiresRiskAcknowledgment('underwater')).toBe(false);
			expect(requiresRiskAcknowledgment(null)).toBe(false);
		});
	});

	describe('formatRiskLevel', () => {
		it('capitalizes risk level', () => {
			expect(formatRiskLevel('low')).toBe('Low');
			expect(formatRiskLevel('medium')).toBe('Medium');
			expect(formatRiskLevel('high')).toBe('High');
			expect(formatRiskLevel('liquidatable')).toBe('Liquidatable');
		});

		it('returns N/A for null', () => {
			expect(formatRiskLevel(null)).toBe('N/A');
		});
	});

	describe('formatLoanStatus', () => {
		it('formats status correctly', () => {
			expect(formatLoanStatus('healthy')).toBe('Healthy');
			expect(formatLoanStatus('at-risk')).toBe('At Risk');
			expect(formatLoanStatus('liquidatable')).toBe('Liquidatable');
			expect(formatLoanStatus('underwater')).toBe('Underwater');
		});

		it('returns Unknown for null', () => {
			expect(formatLoanStatus(null)).toBe('Unknown');
		});
	});

	describe('getRiskColorClass', () => {
		it('returns correct color classes', () => {
			expect(getRiskColorClass('low')).toBe('text-positive');
			expect(getRiskColorClass('medium')).toBe('text-warning');
			expect(getRiskColorClass('high')).toBe('text-negative');
			expect(getRiskColorClass('liquidatable')).toBe('text-negative');
			expect(getRiskColorClass(null)).toBe('text-muted');
		});
	});

	describe('getStatusColorClass', () => {
		it('returns correct color classes', () => {
			expect(getStatusColorClass('healthy')).toBe('text-positive');
			expect(getStatusColorClass('at-risk')).toBe('text-warning');
			expect(getStatusColorClass('liquidatable')).toBe('text-negative');
			expect(getStatusColorClass('underwater')).toBe('text-negative');
			expect(getStatusColorClass(null)).toBe('text-muted');
		});
	});

	describe('Constants', () => {
		it('has correct redemption risk thresholds', () => {
			expect(REDEMPTION_RISK.medium).toBe(0.05);
			expect(REDEMPTION_RISK.low).toBe(0.6);
		});

		it('has correct branch CCR values', () => {
			expect(BRANCH_CCR[0]).toBe(1.5);
			expect(BRANCH_CCR[1]).toBe(1.6);
			expect(BRANCH_CCR[2]).toBe(1.6);
		});

		it('has correct branch MCR values', () => {
			expect(BRANCH_MCR[0]).toBe(1.1);
			expect(BRANCH_MCR[1]).toBe(1.2);
			expect(BRANCH_MCR[2]).toBe(1.2);
		});
	});
});
