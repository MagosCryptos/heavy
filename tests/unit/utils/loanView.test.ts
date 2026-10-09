import { describe, it, expect } from 'vitest';
import { buildLoanView } from '#lib/utils/loanView.js';
import type { FormattedTrove } from '#lib/graphql/index.js';

const WAD = 10n ** 18n;

function makeTrove(overrides: Partial<FormattedTrove> = {}): FormattedTrove {
	return {
		id: '1-0xabc123-42',
		troveId: '42',
		collateralIndex: 1,
		collateralSymbol: 'WSTETH',
		status: 'active',
		deposit: 5n * WAD,
		debt: 8500n * WAD,
		interestRate: 55n * 10n ** 15n,
		interestRatePercent: 5.5,
		collateralRatio: null,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: null,
		lastInterestRateAdjTime: null,
		...overrides
	};
}

describe('buildLoanView', () => {
	it('derives branchId from collateralIndex for every branch', () => {
		for (const index of [0, 1, 2] as const) {
			const view = buildLoanView(makeTrove({ collateralIndex: index }), 2450);
			expect(view.branchId).toBe(index);
		}
	});

	it('surfaces the numeric troveId (not the composite subgraph id) for on-chain use', () => {
		const view = buildLoanView(makeTrove(), 2450);
		expect(view.troveId).toBe('42');
		expect(view.id).toBe('1-0xabc123-42');
		expect(() => BigInt(view.troveId)).not.toThrow();
	});

	it('converts 18-decimal bigints to display numbers', () => {
		const view = buildLoanView(makeTrove(), 2450);
		expect(view.collateralAmount).toBe(5);
		expect(view.debtAmount).toBe(8500);
		expect(view.interestRate).toBe(5.5);
	});

	it('computes ltv, liquidation price, and risk from the price', () => {
		// collValue = 5 * 2450 = 12250; ltv = 8500/12250 = 69.39% -> medium
		const view = buildLoanView(makeTrove(), 2450);
		expect(view.ltv).toBeCloseTo(69.39, 1);
		// WSTETH branch (index 1) has a 120% MCR
		expect(view.liquidationPrice).toBeCloseTo((8500 * 1.2) / 5, 6);
		expect(view.riskLevel).toBe('medium');
	});

	it('uses the branch MCR for the liquidation price (110% ETH, 120% LSTs)', () => {
		const eth = buildLoanView(makeTrove({ collateralIndex: 0 }), 2450);
		const reth = buildLoanView(makeTrove({ collateralIndex: 2 }), 2450);
		expect(eth.liquidationPrice).toBeCloseTo((8500 * 1.1) / 5, 6);
		expect(reth.liquidationPrice).toBeCloseTo((8500 * 1.2) / 5, 6);
	});

	it('maps ltv thresholds to risk levels', () => {
		const trove = makeTrove();
		// price 4000 -> ltv 42.5% -> low
		expect(buildLoanView(trove, 4000).riskLevel).toBe('low');
		// price 2100 -> ltv 80.95% -> high
		expect(buildLoanView(trove, 2100).riskLevel).toBe('high');
		// price 1900 -> ltv 89.5% -> critical
		expect(buildLoanView(trove, 1900).riskLevel).toBe('critical');
	});

	it('handles a zero-debt trove without dividing by zero', () => {
		const view = buildLoanView(makeTrove({ debt: 0n }), 2450);
		expect(view.ltv).toBe(0);
		expect(view.liquidationPrice).toBe(0);
		expect(view.riskLevel).toBe('low');
	});

	it('reports unknown ltv and risk when no price is available', () => {
		const view = buildLoanView(makeTrove(), undefined);
		expect(view.ltv).toBeNull();
		expect(view.riskLevel).toBeNull();
		// Liquidation price is price-independent and stays available
		expect(view.liquidationPrice).toBeCloseTo((8500 * 1.2) / 5, 6);
	});

	it('passes the batch manager through', () => {
		const manager = '0x1111111111111111111111111111111111111111';
		expect(buildLoanView(makeTrove({ batchManager: manager }), 2450).batchManager).toBe(manager);
		expect(buildLoanView(makeTrove(), 2450).batchManager).toBeNull();
	});
});
