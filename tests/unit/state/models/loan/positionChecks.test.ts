import { describe, it, expect } from 'vitest';
import {
	isValidInterestRate,
	meetsMinDebt,
	meetsMinCollateralRatio,
	isBelowBatchFloor,
	maxCollateralRemoval,
	batchCollateralRatioMessage,
	requiresRiskAcknowledgment,
	isPastLiquidation,
	riskAllowsSubmit,
	MIN_DEBT_BOLD,
	MIN_INTEREST_RATE_PCT,
	MAX_INTEREST_RATE_PCT
} from '#lib/state/models/loan/positionChecks.js';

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

describe('batchCollateralRatioMessage', () => {
	it('says what a batch needs', () => {
		expect(batchCollateralRatioMessage(0)).toBe(
			'Loans in a batch need a collateral ratio of at least 120%.'
		);
		expect(batchCollateralRatioMessage(1)).toContain('130%');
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

describe('maxCollateralRemoval', () => {
	const WAD = 10n ** 18n;
	// 10 ETH at $2,000 against 10,000 BOLD on the ETH branch (MCR 110%)
	const trove = {
		deposit: 10n * WAD,
		remainingDebt: 10_000n * WAD,
		price: 2000n * WAD,
		branchId: 0,
		inBatch: false
	};

	it('leaves the collateral that keeps the minimum ratio, with 0.1% to spare', () => {
		// 10,000 × 1.1 × 1.001 / 2,000 = 5.5055 ETH must stay
		expect(maxCollateralRemoval(trove)).toBe(10n * WAD - (55055n * WAD) / 10_000n);
	});

	it('leaves more in a batch, which is held to MCR + BCR', () => {
		// 10,000 × 1.2 × 1.001 / 2,000 = 6.006 ETH
		expect(maxCollateralRemoval({ ...trove, inBatch: true })).toBe(
			10n * WAD - (6006n * WAD) / 1000n
		);
	});

	it("measures against the branch's own ratio", () => {
		// wstETH: 120%, so 6.006 ETH-equivalent stays outside a batch
		expect(maxCollateralRemoval({ ...trove, branchId: 1 })).toBe(10n * WAD - (6006n * WAD) / 1000n);
	});

	it('lets the whole deposit go only when no debt is left', () => {
		expect(maxCollateralRemoval({ ...trove, remainingDebt: 0n })).toBe(10n * WAD);
		expect(maxCollateralRemoval({ ...trove, remainingDebt: -1n })).toBe(10n * WAD);
	});

	it('offers nothing when the loan is at its minimum already', () => {
		expect(maxCollateralRemoval({ ...trove, remainingDebt: 19_000n * WAD })).toBeNull();
	});
});
