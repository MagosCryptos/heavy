import { describe, it, expect } from 'vitest';
import {
	ccrRestriction,
	computeCr,
	isBelowCcr,
	projectTcr,
	type BranchTotals
} from '#lib/internals/protocol/rules.js';

/**
 * The branch-level rules of BorrowerOperations, at the exact bigint boundary.
 * Collateral is 1,500 at $2,000, so $3M of collateral, and CCR is 150%: the
 * branch sits exactly on CCR at 2,000,000 BOLD of debt.
 */

const E18 = 10n ** 18n;
const CCR = 15n * 10n ** 17n;
const PRICE = 2000n * E18;

function totals(totalDebt: bigint): BranchTotals {
	return { totalColl: 1500n * E18, totalDebt, price: PRICE, ccr: CCR };
}

const below = totals(2_100_000n * E18); // TCR 142.8%
const normal = totals(1_900_000n * E18); // TCR 157.8%
const atCcr = totals(2_000_000n * E18); // TCR exactly 150%

describe('computeCr and projectTcr', () => {
	it('treats no debt as the maximum ratio, as LiquityMath does', () => {
		expect(computeCr(E18, 0n, PRICE)).toBe(2n ** 256n - 1n);
	});

	it('counts the upfront fee as debt', () => {
		expect(projectTcr(atCcr, {})).toBe(CCR);
		expect(projectTcr(atCcr, { upfrontFee: 1n })).toBeLessThan(CCR);
		expect(projectTcr(atCcr, { debtIncrease: 1n })).toBe(projectTcr(atCcr, { upfrontFee: 1n }));
	});

	it('is below CCR only strictly under it', () => {
		expect(isBelowCcr(atCcr)).toBe(false);
		expect(isBelowCcr(totals(2_000_000n * E18 + 1n))).toBe(true);
	});
});

describe('ccrRestriction', () => {
	it('never blocks when the totals are unknown', () => {
		expect(ccrRestriction('open', null, { debtIncrease: 10n ** 30n })).toBeNull();
		expect(ccrRestriction('close', undefined, { collDecrease: E18 })).toBeNull();
	});

	describe('open', () => {
		// 300 more collateral ($600k): the branch is back on CCR at 300,000 more debt
		const coll = 300n * E18;

		it('below CCR, allows a loan that brings the branch back to CCR exactly', () => {
			expect(
				ccrRestriction('open', below, { collIncrease: coll, debtIncrease: 300_000n * E18 })
			).toBeNull();
			expect(
				ccrRestriction('open', below, {
					collIncrease: coll,
					debtIncrease: 299_000n * E18,
					upfrontFee: 1_000n * E18
				})
			).toBeNull();
		});

		it('below CCR, blocks one wei more', () => {
			const restriction = ccrRestriction('open', below, {
				collIncrease: coll,
				debtIncrease: 300_000n * E18 + 1n
			});
			expect(restriction?.code).toBe('open');
			expect(restriction?.message).toContain(
				'collateral ratio is 142.8%, under its critical ratio of 150%'
			);
			expect(restriction?.message).toContain('would leave it at 149.9%');
		});

		it('in normal mode, blocks a loan that pushes the branch under CCR', () => {
			// 100,000 more debt with no collateral lands exactly on CCR
			expect(ccrRestriction('open', normal, { debtIncrease: 100_000n * E18 })).toBeNull();
			const restriction = ccrRestriction('open', normal, { debtIncrease: 100_000n * E18 + 1n });
			expect(restriction?.code).toBe('open');
			expect(restriction?.message).toContain('would bring the branch');
			expect(restriction?.message).not.toContain('Safety Mode');
		});
	});

	describe('adjust', () => {
		it('below CCR, allows borrowing only when the branch ends on CCR or above', () => {
			const change = { collIncrease: 300n * E18, debtIncrease: 300_000n * E18 };
			expect(ccrRestriction('adjust', below, change)).toBeNull();
			const restriction = ccrRestriction('adjust', below, {
				...change,
				debtIncrease: change.debtIncrease + 1n
			});
			expect(restriction?.code).toBe('borrow');
		});

		it('below CCR, blocks a lever up, which always lowers the ratio', () => {
			// 10 collateral bought with 20,100 BOLD of debt
			const restriction = ccrRestriction('adjust', below, {
				collIncrease: 10n * E18,
				debtIncrease: 20_100n * E18
			});
			expect(restriction?.code).toBe('borrow');
		});

		it('below CCR, allows adding collateral or repaying alone', () => {
			expect(ccrRestriction('adjust', below, { collIncrease: E18 })).toBeNull();
			expect(ccrRestriction('adjust', below, { debtDecrease: 100n * E18 })).toBeNull();
		});

		it('below CCR, needs a repayment worth the withdrawn collateral at the oracle price', () => {
			// 1 collateral at $2,000
			expect(
				ccrRestriction('adjust', below, { collDecrease: E18, debtDecrease: 2000n * E18 })
			).toBeNull();
			const restriction = ccrRestriction('adjust', below, {
				collDecrease: E18,
				debtDecrease: 2000n * E18 - 1n
			});
			expect(restriction?.code).toBe('withdraw');
			expect(restriction?.message).toContain('repay at least 2,000.00 BOLD');
		});

		it('rounds the needed repayment up to the cent', () => {
			const restriction = ccrRestriction('adjust', below, { collDecrease: E18 + 1n });
			expect(restriction?.message).toContain('repay at least 2,000.01 BOLD');
		});

		it('below CCR, blocks a lever down whose swap returns less than the collateral is worth', () => {
			// 1 collateral swapped for 1,990 BOLD, under its $2,000 oracle value
			const restriction = ccrRestriction('adjust', below, {
				collDecrease: E18,
				debtDecrease: 1990n * E18
			});
			expect(restriction?.code).toBe('withdraw');
		});

		it('words a lever down as a sale, with the quoted return', () => {
			const restriction = ccrRestriction(
				'adjust',
				below,
				{ collDecrease: E18, debtDecrease: 1990n * E18 },
				{ swap: true }
			);
			expect(restriction?.code).toBe('withdraw');
			expect(restriction?.message).toContain(
				"the sale returns at least the collateral's oracle value, 2,000.00 BOLD here, and this swap is quoted at 1,990.00 BOLD"
			);
			expect(restriction?.message).not.toContain('Withdrawing collateral');
		});

		it('in normal mode, allows anything that keeps the branch on CCR or above', () => {
			expect(ccrRestriction('adjust', normal, { debtIncrease: 100_000n * E18 })).toBeNull();
			// A withdrawal with no repayment is fine in normal mode
			expect(ccrRestriction('adjust', normal, { collDecrease: E18 })).toBeNull();
			const restriction = ccrRestriction('adjust', normal, { debtIncrease: 100_000n * E18 + 1n });
			expect(restriction?.code).toBe('pushBelow');
			expect(restriction?.message).not.toContain('Safety Mode');
		});
	});

	describe('close', () => {
		it('below CCR, blocks closing a loan that leaves the branch under CCR', () => {
			// ICR 200%: taking it out lowers the branch further
			const restriction = ccrRestriction('close', below, {
				collDecrease: 10n * E18,
				debtDecrease: 10_000n * E18
			});
			expect(restriction?.code).toBe('close');
			expect(restriction?.message).toContain('Safety Mode');
		});

		it('allows a close that lifts the branch back to CCR', () => {
			// Just under CCR; a loan at ICR 133% leaves it above
			const justBelow = totals(2_000_000n * E18 + 1_000n);
			expect(isBelowCcr(justBelow)).toBe(true);
			expect(
				ccrRestriction('close', justBelow, { collDecrease: E18, debtDecrease: 1500n * E18 })
			).toBeNull();
		});

		it('allows one that leaves the branch exactly on CCR, and not a wei of debt more', () => {
			// 150 collateral of 1,500 and 100,000 of 1,900,000 BOLD: $2.7M against 1.8M
			const loan = { collDecrease: 150n * E18, debtDecrease: 100_000n * E18 };
			expect(ccrRestriction('close', normal, loan)).toBeNull();
			expect(
				ccrRestriction('close', normal, { ...loan, debtDecrease: loan.debtDecrease - 1n })?.code
			).toBe('close');
		});

		it('skips the check on a shut-down branch', () => {
			expect(
				ccrRestriction(
					'close',
					below,
					{ collDecrease: 10n * E18, debtDecrease: 10_000n * E18 },
					{ shutDown: true }
				)
			).toBeNull();
		});

		it('in normal mode, blocks a close that pushes the branch under CCR', () => {
			const restriction = ccrRestriction('close', atCcr, { collDecrease: E18, debtDecrease: 1n });
			expect(restriction?.code).toBe('close');
			expect(restriction?.message).not.toContain('Safety Mode');
			expect(
				ccrRestriction('close', normal, { collDecrease: E18, debtDecrease: 1000n * E18 })
			).toBeNull();
		});
	});

	describe('fee', () => {
		it('below CCR, blocks any upfront fee', () => {
			expect(ccrRestriction('fee', below, { upfrontFee: 1n })?.code).toBe('fee');
		});

		it('in normal mode, blocks only a fee that pushes the branch under CCR', () => {
			expect(ccrRestriction('fee', normal, { upfrontFee: 100n * E18 })).toBeNull();
			expect(ccrRestriction('fee', atCcr, { upfrontFee: 0n })).toBeNull();
			expect(ccrRestriction('fee', atCcr, { upfrontFee: 1n })?.code).toBe('fee');
		});
	});

	it('prints a ratio just under CCR rounded down, never as CCR itself', () => {
		const justBelow = totals(2_000_000n * E18 + 1n);
		const restriction = ccrRestriction('fee', justBelow, { upfrontFee: 1n });
		expect(restriction?.message).toContain('collateral ratio is 149.9%');
	});
});
