import { describe, it, expect } from 'vitest';
import { redemptionRisk } from '#lib/state/models/loan/redemptionRisk.js';

const WAD = 10n ** 18n;
const TOTAL = 1_000_000n * WAD;

/**
 * Redemptions take the lowest rates first: a rate with more than 60% of the
 * branch's debt ahead of it is low risk, under 5% high. The thresholds are
 * the rule's (risk.test.ts); this is the conversion from the state objects' figures.
 */
describe('redemptionRisk', () => {
	it('is unknown while the figures are, or the branch has no debt', () => {
		expect(redemptionRisk(null)).toBeNull();
		expect(redemptionRisk({ debtInFront: 5n * WAD, branchTotalDebt: 0n })).toBeNull();
	});

	it('reads the debt ahead as a share of the branch total', () => {
		expect(redemptionRisk({ debtInFront: 700_000n * WAD, branchTotalDebt: TOTAL })).toBe('low');
		expect(redemptionRisk({ debtInFront: 300_000n * WAD, branchTotalDebt: TOTAL })).toBe('medium');
		expect(redemptionRisk({ debtInFront: 20_000n * WAD, branchTotalDebt: TOTAL })).toBe('high');
		expect(redemptionRisk({ debtInFront: 0n, branchTotalDebt: TOTAL })).toBe('high');
	});
});
