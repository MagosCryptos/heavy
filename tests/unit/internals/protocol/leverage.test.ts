import { describe, it, expect } from 'vitest';
import {
	getLeverageFactorFromLtv,
	roundLeverageFactor,
	getLiquidationPrice,
	getLeverageFactorFromLiquidationPrice,
	getLiquidationPriceFromLeverage,
	getLtv,
	getLiquidationRisk,
	getMaxLeverageFactor,
	calculateLeverageFromPosition,
	applySlippage,
	MAX_LTV_ALLOWED_RATIO,
	SLIPPAGE_TOLERANCE
} from '#lib/internals/protocol/rules.js';

describe('Leverage Math Utilities', () => {
	describe('getLeverageFactorFromLtv', () => {
		it('returns 1 for 0% LTV', () => {
			expect(getLeverageFactorFromLtv(0)).toBe(1);
		});

		it('returns 2 for 50% LTV', () => {
			expect(getLeverageFactorFromLtv(0.5)).toBe(2);
		});

		it('returns Infinity for 100% LTV', () => {
			expect(getLeverageFactorFromLtv(1)).toBe(Infinity);
		});

		it('calculates correctly for 66.67% LTV', () => {
			// leverage = 1 / (1 - 0.6667) = 3
			expect(getLeverageFactorFromLtv(0.6667)).toBeCloseTo(3, 1);
		});
	});

	describe('roundLeverageFactor', () => {
		it('rounds to precision', () => {
			expect(roundLeverageFactor(2.04)).toBe(2.0);
			// JavaScript Math.round rounds 0.5 to nearest even (banker's rounding varies)
			expect(roundLeverageFactor(2.06)).toBe(2.1);
			expect(roundLeverageFactor(2.14)).toBe(2.1);
			expect(roundLeverageFactor(2.16)).toBe(2.2);
		});
	});

	describe('getLiquidationPrice', () => {
		it('returns null for invalid inputs', () => {
			expect(getLiquidationPrice(0, 1000, 1.1)).toBeNull();
			expect(getLiquidationPrice(10, 0, 1.1)).toBeNull();
			expect(getLiquidationPrice(10, 1000, 1)).toBeNull();
		});

		it('calculates liquidation price correctly', () => {
			// deposit = 10 ETH, debt = 10000 BOLD, minCollRatio = 1.1
			// liquidationPrice = (10000 * 1.1) / 10 = 1100
			expect(getLiquidationPrice(10, 10000, 1.1)).toBe(1100);
		});
	});

	describe('getLeverageFactorFromLiquidationPrice', () => {
		it('inverts the liquidation price at a leverage', () => {
			// $2,000 at 110%: 3x liquidates at 2,200 × 2/3
			expect(getLeverageFactorFromLiquidationPrice(2200 * (2 / 3), 2000, 1.1)).toBeCloseTo(3, 12);
			// 1x has no debt, so no liquidation price above 0
			expect(getLeverageFactorFromLiquidationPrice(0, 2000, 1.1)).toBe(1);
		});

		it('agrees with the liquidation price of the position it implies', () => {
			// 5 ETH at 4x is 20 ETH against 15 ETH × $2,500 of debt
			const liquidation = getLiquidationPrice(20, 15 * 2500, 1.1)!;
			expect(getLeverageFactorFromLiquidationPrice(liquidation, 2500, 1.1)).toBeCloseTo(4, 12);
			expect(getLiquidationPriceFromLeverage(4, 2500, 1.1)).toBeCloseTo(liquidation, 9);
		});

		it('is null where no leverage reaches: at or above price × MCR, or without a price', () => {
			expect(getLeverageFactorFromLiquidationPrice(2200, 2000, 1.1)).toBeNull();
			expect(getLeverageFactorFromLiquidationPrice(2500, 2000, 1.1)).toBeNull();
			expect(getLeverageFactorFromLiquidationPrice(1000, 0, 1.1)).toBeNull();
		});
	});

	describe('getLiquidationPriceFromLeverage', () => {
		it('is null without leverage or a price', () => {
			expect(getLiquidationPriceFromLeverage(1, 2000, 1.1)).toBeNull();
			expect(getLiquidationPriceFromLeverage(3, 0, 1.1)).toBeNull();
		});
	});

	describe('getLtv', () => {
		it('returns null for zero deposit', () => {
			expect(getLtv(0, 1000, 2500)).toBeNull();
		});

		it('calculates LTV correctly', () => {
			// deposit = 10 ETH at $2500 = $25000, debt = $10000
			// LTV = 10000 / 25000 = 0.4 = 40%
			expect(getLtv(10, 10000, 2500)).toBe(0.4);
		});
	});

	// Where a loan's badge turns, from both sides of each turn: at 54% and 73% of
	// the most its branch allows, as the reference frontend's does, and past all of it
	describe('getLiquidationRisk', () => {
		it.each([
			['an ETH loan, liquidated past 90.9%', 1 / 1.1, 0.49, 0.4911, 0.663, 0.664, 0.909, 0.9095],
			['an LST loan, liquidated past 83.3%', 1 / 1.2, 0.449, 0.4501, 0.608, 0.609, 0.833, 0.8335]
		])('%s', (_loan, maxLtv, low, medium, stillMedium, high, stillHigh, liquidatable) => {
			const levels = [low, medium, stillMedium, high, stillHigh, liquidatable].map((ltv) =>
				getLiquidationRisk(ltv, maxLtv)
			);
			expect(levels).toEqual(['low', 'medium', 'medium', 'high', 'high', 'liquidatable']);
		});

		// TroveManager liquidates a loan under the minimum ratio, not one at it
		it('calls a loan at the maximum itself high, not liquidatable', () => {
			expect(getLiquidationRisk(0.8, 0.8)).toBe('high');
		});
	});

	describe('getMaxLeverageFactor', () => {
		it('calculates max leverage for 110% collateral ratio', () => {
			// maxLTV = 1/1.1 = 0.9091
			// maxLtvAllowed = 0.9091 * 0.9167 = 0.8333
			// maxLeverage = 1 / (1 - 0.8333) = 6
			const maxLev = getMaxLeverageFactor(1.1);
			expect(maxLev).toBeGreaterThan(5);
			expect(maxLev).toBeLessThan(7);
		});
	});

	describe('calculateLeverageFromPosition', () => {
		it('calculates leverage factor from position', () => {
			// 10 ETH at $2500 = $25000 collateral, $12500 debt = 2x leverage
			expect(calculateLeverageFromPosition(10, 12500, 2500)).toBe(2);
		});
	});

	describe('applySlippage', () => {
		it('increases amount with slippage', () => {
			const amount = 1000000000000000000n; // 1 ETH
			const result = applySlippage(amount, 0.05, true);
			expect(result).toBe(1050000000000000000n); // 1.05 ETH
		});

		it('decreases amount with slippage', () => {
			const amount = 1000000000000000000n;
			const result = applySlippage(amount, 0.05, false);
			expect(result).toBe(950000000000000000n); // 0.95 ETH
		});
	});

	describe('constants', () => {
		it('has correct MAX_LTV_ALLOWED_RATIO', () => {
			expect(MAX_LTV_ALLOWED_RATIO).toBeCloseTo(0.9167, 3);
		});

		it('has correct SLIPPAGE_TOLERANCE (0.05%, matching the reference)', () => {
			// Must be 0.0005, not 0.05 — on open/lever-up the zapper spends the full
			// quoted BOLD as exact-input debt, so 5% would draw ~5% excess debt.
			expect(SLIPPAGE_TOLERANCE).toBe(0.0005);
		});
	});
});
