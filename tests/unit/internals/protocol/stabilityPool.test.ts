import { describe, it, expect } from 'vitest';
import { previewSpChange, poolShare } from '#lib/internals/protocol/stabilityPool.js';

const WAD = 10n ** 18n;
const position = { deposit: 1_000n * WAD, yieldGain: 10n * WAD };
const pool = 100_000n * WAD;

describe('previewSpChange', () => {
	// provideToSP(topUp, false): the yield gain joins the deposit
	it('adds the top-up and the unpaid yield on a deposit', () => {
		expect(previewSpChange(position, pool, { kind: 'deposit', amount: 500n * WAD })).toEqual({
			deposit: 1_510n * WAD,
			poolTotal: 100_510n * WAD
		});
	});

	it('keeps the yield in the deposit on a withdrawal that does not claim', () => {
		expect(
			previewSpChange(position, pool, { kind: 'withdraw', amount: 400n * WAD, claim: false })
		).toEqual({ deposit: 610n * WAD, poolTotal: 99_610n * WAD });
	});

	it('pays the yield out on a withdrawal that claims', () => {
		expect(
			previewSpChange(position, pool, { kind: 'withdraw', amount: 400n * WAD, claim: true })
		).toEqual({ deposit: 600n * WAD, poolTotal: 99_600n * WAD });
	});

	it('withdraws at most the deposit, as the contract does', () => {
		expect(
			previewSpChange(position, pool, { kind: 'withdraw', amount: 5_000n * WAD, claim: true })
		).toEqual({ deposit: 0n, poolTotal: 99_000n * WAD });
	});
});

describe('poolShare', () => {
	it('is the deposit over the pool, as a 1e18 fraction', () => {
		expect(poolShare(1_000n * WAD, pool)).toBe(10n ** 16n); // 1%
	});

	it('is unknown for an empty pool', () => {
		expect(poolShare(0n, 0n)).toBeNull();
	});
});
