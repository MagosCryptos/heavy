import { describe, it, expect } from 'vitest';
import {
	leverageLimits,
	snapLeverage,
	liquidationPriceAtLeverage,
	leverageAtLiquidationPrice,
	leverageOf,
	leveragedPosition
} from '#lib/state/models/loan/leverage.js';

/**
 * The leverage the multiply form and the loan's leverage tab offer. The maths
 * are the rules' (leverage.test.ts); these pin how a branch sets the limits
 * and what the forms are handed.
 */

describe('leverageLimits', () => {
	it("tops out at the branch's own MCR", () => {
		// ETH: LTV allowed 0.909 × 0.9167 = 83.3%, so 6x; wstETH: 76.4%, so about 4.2x
		expect(leverageLimits(0).max).toBeCloseTo(6, 3);
		expect(leverageLimits(1).max).toBeCloseTo(4.235, 3);
		expect(leverageLimits(0).min).toBe(1.1);
	});
});

describe('snapLeverage', () => {
	it("caps at the branch's maximum and keeps the slider's 0.1 steps", () => {
		expect(snapLeverage(2.34, 6)).toBeCloseTo(2.3, 10);
		expect(snapLeverage(9, 6)).toBe(6);
		expect(snapLeverage(7, 4.235)).toBeCloseTo(4.2, 10);
	});
});

describe('liquidationPriceAtLeverage', () => {
	it("is the price at which the branch's MCR is reached", () => {
		// 2x on ETH at $2,000: the debt is half the value, so liquidation at 1.1 × 1,000
		expect(liquidationPriceAtLeverage(2, 2000, 0)).toBeCloseTo(1100, 6);
		expect(liquidationPriceAtLeverage(2, 2000, 1)).toBeCloseTo(1200, 6);
	});

	it('is none at 1x, which borrows nothing', () => {
		expect(liquidationPriceAtLeverage(1, 2000, 0)).toBeNull();
	});
});

describe('leverageAtLiquidationPrice', () => {
	const range = { min: 1.1, max: 6 };

	it('inverts liquidationPriceAtLeverage, on the slider steps', () => {
		expect(leverageAtLiquidationPrice(1100, 2000, 0, range)).toBeCloseTo(2, 10);
		expect(leverageAtLiquidationPrice(1200, 2000, 1, range)).toBeCloseTo(2, 10);
	});

	it('asks for the most there is when no leverage reaches the price', () => {
		// At or above price × MCR the position is liquidatable already
		expect(leverageAtLiquidationPrice(2300, 2000, 0, range)).toBe(6);
	});

	it('stays within the range', () => {
		// 10 → the price of a 1.0526x position, under the least the form offers
		expect(leverageAtLiquidationPrice(100, 2000, 0, range)).toBe(1.1);
		expect(leverageAtLiquidationPrice(2150, 2000, 0, range)).toBe(6);
	});
});

describe('leverageOf', () => {
	it('is the position over its equity, and infinite when the debt is the whole value', () => {
		expect(leverageOf(10, 10_000, 2000)).toBe(2);
		expect(leverageOf(10, 20_000, 2000)).toBe(Infinity);
	});
});

describe('leveragedPosition', () => {
	it('gives the leverage and the equity in collateral terms', () => {
		expect(leveragedPosition({ branchId: 0, collateral: 10, debt: 10_000, price: 2000 })).toEqual({
			leverage: 2,
			netValue: 5
		});
	});

	it('knows neither without a price, or for a position with no equity', () => {
		expect(leveragedPosition({ branchId: 0, collateral: 10, debt: 10_000, price: null })).toEqual({
			leverage: null,
			netValue: null
		});
		expect(
			leveragedPosition({ branchId: 0, collateral: 10, debt: 20_000, price: 2000 }).leverage
		).toBeNull();
	});
});
