import { describe, it, expect } from 'vitest';
import {
	isValidInterestRate,
	meetsMinDebt,
	meetsMinCollateralRatio,
	isBelowBatchFloor,
	MIN_DEBT_BOLD,
	MIN_INTEREST_RATE_PCT,
	MAX_INTEREST_RATE_PCT
} from '#lib/validation/position.js';

describe('isValidInterestRate', () => {
	it('accepts the inclusive bounds 0.5% and 250%', () => {
		expect(isValidInterestRate(MIN_INTEREST_RATE_PCT)).toBe(true);
		expect(isValidInterestRate(MAX_INTEREST_RATE_PCT)).toBe(true);
		expect(isValidInterestRate(5.5)).toBe(true);
	});

	it('rejects below-min, above-max, zero and NaN', () => {
		expect(isValidInterestRate(0.4)).toBe(false);
		expect(isValidInterestRate(250.1)).toBe(false);
		expect(isValidInterestRate(0)).toBe(false);
		expect(isValidInterestRate(NaN)).toBe(false);
	});
});

describe('meetsMinDebt', () => {
	it('requires at least MIN_DEBT (2000 BOLD)', () => {
		expect(meetsMinDebt(MIN_DEBT_BOLD)).toBe(true);
		expect(meetsMinDebt(5000)).toBe(true);
		expect(meetsMinDebt(1999.99)).toBe(false);
		expect(meetsMinDebt(0)).toBe(false);
		expect(meetsMinDebt(NaN)).toBe(false);
	});
});

describe('meetsMinCollateralRatio', () => {
	it('treats a debt-free position as always safe', () => {
		expect(meetsMinCollateralRatio(0, 0, 0)).toBe(true);
		expect(meetsMinCollateralRatio(0, -5, 0)).toBe(true);
	});

	it('rejects non-positive collateral against real debt', () => {
		expect(meetsMinCollateralRatio(0, 2000, 0)).toBe(false);
		expect(meetsMinCollateralRatio(-100, 2000, 0)).toBe(false);
	});

	it('checks collateral value / debt against the branch MCR (ETH = 110%)', () => {
		// ratio exactly at MCR passes
		expect(meetsMinCollateralRatio(2200, 2000, 0)).toBe(true);
		// just below MCR fails
		expect(meetsMinCollateralRatio(2199, 2000, 0)).toBe(false);
		// well above MCR passes
		expect(meetsMinCollateralRatio(4000, 2000, 0)).toBe(true);
	});

	// BorrowerOperations reverts ICRBelowMCRPlusBCR under MCR + BCR (10%)
	it('asks a trove in a batch for MCR + BCR', () => {
		expect(meetsMinCollateralRatio(2318, 2000, 0, true)).toBe(false); // 115.9%
		expect(meetsMinCollateralRatio(2400, 2000, 0, true)).toBe(true); // 120%
		expect(meetsMinCollateralRatio(2599, 2000, 1, true)).toBe(false);
		expect(meetsMinCollateralRatio(2600, 2000, 2, true)).toBe(true); // 130%
	});
});

describe('isBelowBatchFloor', () => {
	// ETH: MCR 110%, so a batch asks for 120%
	it('is true under MCR + BCR in a batch, though above MCR', () => {
		expect(isBelowBatchFloor(true, 2318, 2000, 0)).toBe(true); // 115.9%
		expect(isBelowBatchFloor(true, 2400, 2000, 0)).toBe(false); // 120%
	});

	it('is about the batch only', () => {
		expect(isBelowBatchFloor(false, 2318, 2000, 0)).toBe(false);
	});

	it('uses the branch’s own minimum', () => {
		expect(isBelowBatchFloor(true, 2599, 2000, 1)).toBe(true);
		expect(isBelowBatchFloor(true, 2600, 2000, 1)).toBe(false);
	});

	it('is not judged without a collateral value', () => {
		expect(isBelowBatchFloor(true, null, 2000, 0)).toBe(false);
	});

	it('is false for a position with no debt', () => {
		expect(isBelowBatchFloor(true, 0, 0, 0)).toBe(false);
	});
});
