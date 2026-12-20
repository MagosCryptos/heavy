import { describe, it, expect } from 'vitest';
import {
	redemptionShielded,
	takesRedemptions,
	type BranchTotals
} from '#lib/internals/protocol/rules.js';

/**
 * Which branches a redemption takes nothing from, as
 * CollateralRegistry.redeemCollateral routes one: over the branches that take
 * redemptions, by the debt each has over its stability pool's deposits, and by
 * debt alone when none of them has any.
 */

const E18 = 10n ** 18n;

/** A branch of 1,000 BOLD of debt whose collateral is worth `ratio` of it (1e18 is 100%) */
const totals = (ratio: bigint): BranchTotals => ({
	totalColl: ratio,
	totalDebt: 1000n * E18,
	price: 1000n * E18,
	ccr: 15n * 10n ** 17n
});

describe('takesRedemptions', () => {
	// TroveManager.getUnbackedPortionPriceAndRedeemability: TCR >= SCR && shutdownTime == 0
	it('holds at the shutdown ratio and not a wei under it: 110% on ETH, 120% on the LSTs', () => {
		expect(takesRedemptions(0, totals(11n * 10n ** 17n), false)).toBe(true);
		expect(takesRedemptions(0, totals(11n * 10n ** 17n - 1n), false)).toBe(false);
		for (const branchId of [1, 2] as const) {
			expect(takesRedemptions(branchId, totals(12n * 10n ** 17n), false)).toBe(true);
			expect(takesRedemptions(branchId, totals(12n * 10n ** 17n - 1n), false)).toBe(false);
			expect(takesRedemptions(branchId, totals(11n * 10n ** 17n), false)).toBe(false);
		}
	});

	it('does not hold for a branch that is shut down, whatever its ratio', () => {
		expect(takesRedemptions(0, totals(2n * E18), true)).toBe(false);
	});
});

describe('redemptionShielded', () => {
	const pool = (symbol: string, totalDeposits: bigint, branchDebt: bigint) => ({
		symbol,
		totalDeposits,
		branchDebt
	});
	const all = () => true;
	const symbols = (pools: { symbol: string }[]) => pools.map((p) => p.symbol);

	it('shields a branch whose pool covers its debt while another has debt uncovered', () => {
		const pools = [pool('ETH', 1000n, 900n), pool('WSTETH', 500n, 600n), pool('RETH', 0n, 100n)];
		expect(symbols(redemptionShielded(pools, all))).toEqual(['ETH']);
	});

	it('counts deposits equal to the debt as covering it, as upstream does', () => {
		const pools = [pool('ETH', 700n, 700n), pool('WSTETH', 0n, 1n)];
		expect(symbols(redemptionShielded(pools, all))).toEqual(['ETH']);
	});

	// With no unbacked debt anywhere the contract splits a redemption by branch
	// debt: the rule said every branch was shielded
	it('shields none when every branch that takes redemptions is covered', () => {
		const pools = [pool('ETH', 1000n, 900n), pool('WSTETH', 700n, 600n), pool('RETH', 100n, 100n)];
		expect(redemptionShielded(pools, all)).toEqual([]);
	});

	// The only branch with uncovered debt takes no redemption (shut down, or
	// under its shutdown ratio): the rest are split by debt
	it('shields none when the only uncovered branch takes no redemptions', () => {
		const pools = [pool('ETH', 1000n, 900n), pool('WSTETH', 700n, 600n), pool('RETH', 0n, 100n)];
		expect(redemptionShielded(pools, (p) => p.symbol !== 'RETH')).toEqual([]);
	});

	it('does not call a branch that takes no redemptions shielded: nobody borrows there', () => {
		const pools = [pool('ETH', 1000n, 900n), pool('WSTETH', 0n, 600n), pool('RETH', 500n, 100n)];
		expect(symbols(redemptionShielded(pools, (p) => p.symbol !== 'RETH'))).toEqual(['ETH']);
	});

	it('shields none with no pool known', () => {
		expect(redemptionShielded([], all)).toEqual([]);
	});
});
