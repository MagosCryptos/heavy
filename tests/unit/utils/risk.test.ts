import { describe, it, expect } from 'vitest';
import {
	getLoanDetails,
	getRedemptionRisk,
	getBranchMCR,
	getMinCollateralRatio,
	batchCollateralRatioMessage,
	getPositionRisk,
	toRiskBadgeLevel,
	requiresRiskAcknowledgment,
	isPastLiquidation,
	riskAllowsSubmit,
	REDEMPTION_RISK,
	BRANCH_MCR,
	BRANCH_BCR
} from '#lib/utils/risk.js';
import { BRANCHES } from '#lib/web3/env.js';

describe('Risk Utilities', () => {
	describe('getLoanDetails', () => {
		const minCollRatio = 1.1; // 110% for ETH
		const collPrice = 3000; // $3000 per ETH

		it('returns healthy status for safe position', () => {
			const deposit = 10; // 10 ETH
			const debt = 10000; // $10,000 BOLD = ~33% LTV
			const details = getLoanDetails({
				deposit: deposit,
				debt: debt,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			expect(details.status).toBe('healthy');
			expect(details.ltv).toBeCloseTo(0.333, 2); // ~33% LTV
			expect(details.liquidationRisk).toBe('low');
		});

		it('returns at-risk status when approaching max LTV', () => {
			const deposit = 10; // 10 ETH = $30,000
			// maxLTV = 1/1.1 = ~90.9%, maxLTVAllowed = 90.9% * 0.9167 = ~83.3%
			// debt/depositUsd > 83.3% triggers at-risk
			const debt = 26000; // ~86.7% LTV
			const details = getLoanDetails({
				deposit: deposit,
				debt: debt,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			expect(details.status).toBe('at-risk');
			expect(details.liquidationRisk).toBe('high');
		});

		it('returns liquidatable status when above max LTV', () => {
			const deposit = 10; // 10 ETH = $30,000
			const debt = 28000; // ~93.3% LTV, above maxLTV (90.9%)
			const details = getLoanDetails({
				deposit: deposit,
				debt: debt,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			expect(details.status).toBe('liquidatable');
			expect(details.liquidationRisk).toBe('liquidatable');
		});

		it('returns underwater status when LTV > 100%', () => {
			const deposit = 10; // 10 ETH = $30,000
			const debt = 35000; // 116.7% LTV
			const details = getLoanDetails({
				deposit: deposit,
				debt: debt,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			expect(details.status).toBe('underwater');
		});

		it('calculates liquidation price correctly', () => {
			const deposit = 10; // 10 ETH
			const debt = 20000; // $20,000 BOLD
			const details = getLoanDetails({
				deposit: deposit,
				debt: debt,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			// liquidationPrice = (debt * minCollRatio) / deposit
			// = (20000 * 1.1) / 10 = $2,200
			expect(details.liquidationPrice).toBeCloseTo(2200, 0);
		});

		it('calculates max debt correctly', () => {
			const deposit = 10; // 10 ETH = $30,000
			const details = getLoanDetails({
				deposit: deposit,
				debt: 0,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			// maxDebt = depositUsd * maxLTV = 30000 * (1/1.1) = ~27,272.73
			expect(details.maxDebt).toBeCloseTo(27272.73, 0);
		});

		it('calculates leverage factor correctly', () => {
			const deposit = 10; // 10 ETH = $30,000
			const debt = 15000; // 50% LTV
			const details = getLoanDetails({
				deposit: deposit,
				debt: debt,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			// leverageFactor = 1 / (1 - LTV) = 1 / (1 - 0.5) = 2
			expect(details.leverageFactor).toBeCloseTo(2, 2);
		});

		it('handles null inputs', () => {
			const details = getLoanDetails({
				deposit: null,
				debt: null,
				interestRate: null,
				minCollRatio,
				collPrice: null
			});

			expect(details.status).toBeNull();
			expect(details.ltv).toBeNull();
			expect(details.liquidationRisk).toBeNull();
			expect(details.liquidationPrice).toBeNull();
		});

		// Debt against no collateral read as no status at all, and the pages
		// previewed it as "LTV 0%, Low"
		it('treats debt against zero collateral as liquidatable', () => {
			const details = getLoanDetails({
				deposit: 0,
				debt: 1000,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			expect(details.ltv).toBeNull();
			expect(details.status).toBe('liquidatable');
			expect(details.liquidationRisk).toBe('liquidatable');
		});

		it('has nothing to assess with zero collateral and no debt', () => {
			const details = getLoanDetails({
				deposit: 0,
				debt: 0,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

			expect(details.status).toBeNull();
		});

		it('handles negative deposit', () => {
			const details = getLoanDetails({
				deposit: -1,
				debt: 1000,
				interestRate: 0.05,
				minCollRatio,
				collPrice: collPrice
			});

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

	describe('getBranchMCR', () => {
		it('returns correct MCR for each branch', () => {
			expect(getBranchMCR(0)).toBe(1.1); // ETH: 110%
			expect(getBranchMCR(1)).toBe(1.2); // WSTETH: 120%
			expect(getBranchMCR(2)).toBe(1.2); // RETH: 120%
		});

		// A guessed ratio passed for the real one in every check built on it
		it('refuses a branch it has no MCR for, rather than guessing one', () => {
			expect(() => getBranchMCR(99)).toThrow('No MCR is known for branch 99');
			expect(() => getBranchMCR(-1)).toThrow('branch -1');
			expect(() => getBranchMCR(NaN)).toThrow('branch NaN');
		});
	});

	// BorrowerOperations.BCR() is 0.1 on all three branches (read 2026-10-10)
	describe('getMinCollateralRatio', () => {
		it('refuses a branch with no BCR in a batch, and with no MCR outside one', () => {
			expect(() => getMinCollateralRatio(99, true)).toThrow('branch 99');
			expect(() => getMinCollateralRatio(99, false)).toThrow('No MCR is known for branch 99');
		});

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

	describe('isPastLiquidation', () => {
		it('is true once the position would be liquidated', () => {
			expect(isPastLiquidation('liquidatable')).toBe(true);
			expect(isPastLiquidation('underwater')).toBe(true);
		});

		it('is false for the rest', () => {
			expect(isPastLiquidation('healthy')).toBe(false);
			expect(isPastLiquidation('at-risk')).toBe(false);
			expect(isPastLiquidation(null)).toBe(false);
		});
	});

	describe('riskAllowsSubmit', () => {
		it('lets a healthy position, or one with no status yet, through', () => {
			expect(riskAllowsSubmit('healthy', false)).toBe(true);
			expect(riskAllowsSubmit(null, false)).toBe(true);
		});

		it('holds an at-risk one until it is acknowledged', () => {
			expect(riskAllowsSubmit('at-risk', false)).toBe(false);
			expect(riskAllowsSubmit('at-risk', true)).toBe(true);
		});

		// An acknowledgment left ticked can't carry a position over the line
		it('refuses one past liquidation, acknowledged or not', () => {
			for (const status of ['liquidatable', 'underwater'] as const) {
				expect(riskAllowsSubmit(status, false)).toBe(false);
				expect(riskAllowsSubmit(status, true)).toBe(false);
			}
		});

		it('does not need an acknowledgment of a healthy position', () => {
			expect(riskAllowsSubmit('healthy', true)).toBe(true);
		});
	});

	describe('Constants', () => {
		it('has correct redemption risk thresholds', () => {
			expect(REDEMPTION_RISK.medium).toBe(0.05);
			expect(REDEMPTION_RISK.low).toBe(0.6);
		});

		it('has correct branch MCR values', () => {
			expect(BRANCH_MCR[0]).toBe(1.1);
			expect(BRANCH_MCR[1]).toBe(1.2);
			expect(BRANCH_MCR[2]).toBe(1.2);
		});

		// The lookups refuse a branch the tables lack, so a branch added to
		// the deployment without its ratios fails here, not in a form
		it('has an MCR and a BCR for every branch of the deployment, and for no other', () => {
			const ids = BRANCHES.map((branch) => String(branch.id));

			expect(Object.keys(BRANCH_MCR)).toEqual(ids);
			expect(Object.keys(BRANCH_BCR)).toEqual(ids);
		});
	});
});
