import { describe, it, expect } from 'vitest';
import {
	isValidInterestRate,
	meetsMinDebt,
	meetsMcr,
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

describe('meetsMcr', () => {
	it('treats a debt-free position as always safe', () => {
		expect(meetsMcr(0, 0, 0)).toBe(true);
		expect(meetsMcr(0, -5, 0)).toBe(true);
	});

	it('rejects non-positive collateral against real debt', () => {
		expect(meetsMcr(0, 2000, 0)).toBe(false);
		expect(meetsMcr(-100, 2000, 0)).toBe(false);
	});

	it('checks collateral value / debt against the branch MCR (ETH = 110%)', () => {
		// ratio exactly at MCR passes
		expect(meetsMcr(2200, 2000, 0)).toBe(true);
		// just below MCR fails
		expect(meetsMcr(2199, 2000, 0)).toBe(false);
		// well above MCR passes
		expect(meetsMcr(4000, 2000, 0)).toBe(true);
	});
});
