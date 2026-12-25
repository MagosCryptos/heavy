/**
 * redemptionRateToPercent, the one redemption-rate helper the redeem page
 * uses. The simulation (simulateRedemption) is tested in redeem-flow.test.ts.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	simulateContract: vi.fn()
}));
vi.mock('#lib/internals/web3/index.js', () => ({ wagmiConfig: {}, getProtocolContract: vi.fn() }));

import { redemptionRateToPercent } from '#lib/internals/protocol/rules.js';

describe('Redemption Utilities', () => {
	describe('redemptionRateToPercent', () => {
		it('converts 0.5% rate correctly', () => {
			const rate = 5000000000000000n; // 0.5% in 18 decimals
			expect(redemptionRateToPercent(rate)).toBe(0.5);
		});

		it('converts 1% rate correctly', () => {
			const rate = 10000000000000000n; // 1%
			expect(redemptionRateToPercent(rate)).toBe(1);
		});

		it('converts 5% rate correctly', () => {
			const rate = 50000000000000000n; // 5%
			expect(redemptionRateToPercent(rate)).toBe(5);
		});

		it('converts 0.1% rate correctly', () => {
			const rate = 1000000000000000n; // 0.1%
			expect(redemptionRateToPercent(rate)).toBeCloseTo(0.1, 10);
		});

		it('handles zero rate', () => {
			expect(redemptionRateToPercent(0n)).toBe(0);
		});
	});
});
