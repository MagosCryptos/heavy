import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';

/**
 * How a position on screen reads, for the borrow and multiply forms and the
 * loan pages. The rules behind are tested in internals/protocol/risk.test.ts
 * and ccr.test.ts; these pin what the forms are handed.
 */

const WAD = 10n ** 18n;

const getBranchTotals = vi.hoisted(() => vi.fn());
vi.mock('#lib/state/index.js', () => ({ safetyMode: { getBranchTotals } }));

const { assessPosition, ccrRestrictionFor, maxLtvLabel } =
	await import('#lib/state/models/loan/positionAssessment.js');

describe('assessPosition', () => {
	// ETH liquidates past 90.9% LTV (MCR 110%), at-risk from 83.3%
	it('reads a healthy position', () => {
		expect(assessPosition({ branchId: 0, collateral: 5, debt: 4000, price: 2000 })).toEqual({
			ltv: 40,
			liquidationPrice: 880,
			riskLevel: 'low',
			status: 'healthy'
		});
	});

	it('asks for an acknowledgment of one near liquidation, and refuses one past it', () => {
		const near = assessPosition({ branchId: 0, collateral: 5, debt: 8500, price: 2000 });
		expect(near.status).toBe('at-risk');
		expect(near.riskLevel).toBe('high');

		const past = assessPosition({ branchId: 0, collateral: 5, debt: 9500, price: 2000 });
		expect(past.status).toBe('liquidatable');
		expect(past.riskLevel).toBe('critical');
	});

	it("judges against the branch's own MCR", () => {
		// 120% on wstETH: liquidates at 6000 × 1.2 / 5, and 8500 of debt is liquidatable at 2000
		const lst = assessPosition({ branchId: 1, collateral: 5, debt: 6000, price: 3000 });
		expect(lst.liquidationPrice).toBe(1440);
		expect(assessPosition({ branchId: 1, collateral: 5, debt: 8500, price: 2000 }).status).toBe(
			'liquidatable'
		);
	});

	it('judges nothing while no collateral is entered, but a deposit of 0 against debt is liquidatable', () => {
		expect(assessPosition({ branchId: 0, collateral: null, debt: 4000, price: 2000 })).toEqual({
			ltv: null,
			liquidationPrice: null,
			riskLevel: null,
			status: null
		});

		const zero = assessPosition({ branchId: 0, collateral: 0, debt: 4000, price: 2000 });
		expect(zero.riskLevel).toBe('critical');
		expect(zero.status).toBe('liquidatable');
	});

	it('knows no LTV or risk without a price, but still the liquidation price', () => {
		expect(assessPosition({ branchId: 0, collateral: 5, debt: 4000, price: null })).toEqual({
			ltv: null,
			liquidationPrice: 880,
			riskLevel: null,
			status: null
		});
	});

	it('has no liquidation price without debt', () => {
		const position = assessPosition({ branchId: 0, collateral: 5, debt: 0, price: 2000 });
		expect(position.liquidationPrice).toBeNull();
		expect(position.status).toBeNull();
	});
});

describe('ccrRestrictionFor', () => {
	// A branch at 150% against a 160% critical ratio: Safety Mode
	const belowCcr: BranchTotals = {
		totalColl: 150n * WAD,
		totalDebt: 200n * WAD,
		price: 2n * WAD,
		ccr: (16n * WAD) / 10n
	};

	beforeEach(() => {
		getBranchTotals.mockReset();
	});

	it("judges the operation against the branch's own totals", () => {
		getBranchTotals.mockImplementation((branchId: number) => (branchId === 1 ? belowCcr : null));

		const change = { collIncrease: 10n * WAD, debtIncrease: 100n * WAD };
		expect(ccrRestrictionFor('open', 1, change)?.code).toBe('open');
		expect(getBranchTotals).toHaveBeenCalledWith(1);
		// Another branch's totals are unknown: the simulation is the backstop
		expect(ccrRestrictionFor('open', 2, change)).toBeNull();
	});

	it('passes the options through', () => {
		getBranchTotals.mockReturnValue(belowCcr);

		const change = { collDecrease: 10n * WAD, debtDecrease: 1n * WAD };
		expect(ccrRestrictionFor('adjust', 0, change)?.message).toContain('Withdrawing collateral');
		expect(ccrRestrictionFor('adjust', 0, change, { swap: true })?.message).toContain(
			'Selling collateral to repay'
		);
	});
});

describe('maxLtvLabel', () => {
	it('is the reciprocal of the branch MCR', () => {
		expect(maxLtvLabel(0)).toBe('90.9%');
		expect(maxLtvLabel(1)).toBe('83.3%');
	});
});
