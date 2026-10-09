/**
 * Integration tests for redemption utilities
 *
 * These tests verify that:
 * 1. Redemption rate functions call CollateralRegistry correctly
 * 2. Rate decay and fee calculations work properly
 * 3. Utility functions format rates correctly
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockReadContract = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

vi.mock('#lib/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: { _testId: 'test-config' },
	getProtocolContract: vi.fn((contractName: string) => ({
		address: `0x${contractName}Address` as `0x${string}`,
		abi: [{ name: contractName }]
	})),
	getBranchContract: vi.fn()
}));

// Import after mocks
import {
	getRedemptionRateWithDecay,
	getBaseRedemptionRate,
	getRedemptionRateForAmount,
	getRedemptionFeeInBold,
	redemptionRateToPercent,
	formatRedemptionFee,
	MIN_REDEMPTION_RATE,
	isMinimumRedemptionRate
} from '#lib/transactions/redemption.js';
import { getProtocolContract } from '#lib/web3/index.js';

describe('Redemption Utilities', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('getRedemptionRateWithDecay', () => {
		it('calls CollateralRegistry correctly', async () => {
			const expectedRate = 7500000000000000n; // 0.75%
			mockReadContract.mockResolvedValueOnce(expectedRate);

			const result = await getRedemptionRateWithDecay();

			expect(result).toBe(expectedRate);
			expect(getProtocolContract).toHaveBeenCalledWith('CollateralRegistry');
			expect(mockReadContract).toHaveBeenCalledWith(
				{ _testId: 'test-config' },
				expect.objectContaining({
					functionName: 'getRedemptionRateWithDecay'
				})
			);
		});

		it('returns minimum rate after full decay', async () => {
			mockReadContract.mockResolvedValueOnce(MIN_REDEMPTION_RATE);

			const result = await getRedemptionRateWithDecay();

			expect(result).toBe(MIN_REDEMPTION_RATE);
			expect(isMinimumRedemptionRate(result)).toBe(true);
		});

		it('returns higher rate before full decay', async () => {
			const elevatedRate = 15000000000000000n; // 1.5%
			mockReadContract.mockResolvedValueOnce(elevatedRate);

			const result = await getRedemptionRateWithDecay();

			expect(result).toBeGreaterThan(MIN_REDEMPTION_RATE);
			expect(isMinimumRedemptionRate(result)).toBe(false);
		});
	});

	describe('getBaseRedemptionRate', () => {
		it('calls CollateralRegistry for base rate', async () => {
			const expectedRate = 10000000000000000n; // 1%
			mockReadContract.mockResolvedValueOnce(expectedRate);

			const result = await getBaseRedemptionRate();

			expect(result).toBe(expectedRate);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'baseRate'
				})
			);
		});

		it('returns zero when no recent redemptions', async () => {
			mockReadContract.mockResolvedValueOnce(0n);

			const result = await getBaseRedemptionRate();

			expect(result).toBe(0n);
		});
	});

	describe('getRedemptionRateForAmount', () => {
		it('calculates rate for specific redemption amount', async () => {
			const expectedRate = 8000000000000000n; // 0.8%
			const redeemAmount = 100000000000000000000000n; // 100,000 BOLD
			mockReadContract.mockResolvedValueOnce(expectedRate);

			const result = await getRedemptionRateForAmount(redeemAmount);

			expect(result).toBe(expectedRate);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'getRedemptionRateForRedeemedAmount',
					args: [redeemAmount]
				})
			);
		});

		it('returns higher rate for larger redemptions', async () => {
			// Small redemption
			const smallRate = 5500000000000000n; // 0.55%
			mockReadContract.mockResolvedValueOnce(smallRate);
			const smallResult = await getRedemptionRateForAmount(1000000000000000000000n); // 1,000 BOLD

			// Large redemption would increase baseRate more
			const largeRate = 12000000000000000n; // 1.2%
			mockReadContract.mockResolvedValueOnce(largeRate);
			const largeResult = await getRedemptionRateForAmount(1000000000000000000000000n); // 1,000,000 BOLD

			expect(largeResult).toBeGreaterThan(smallResult);
		});
	});

	describe('getRedemptionFeeInBold', () => {
		it('calculates effective fee for redemption amount', async () => {
			const redeemAmount = 10000000000000000000000n; // 10,000 BOLD
			const expectedFee = 50000000000000000000n; // 50 BOLD (0.5% of 10,000)
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const result = await getRedemptionFeeInBold(redeemAmount);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'getEffectiveRedemptionFeeInBold',
					args: [redeemAmount]
				})
			);
		});

		it('returns zero fee for zero amount', async () => {
			mockReadContract.mockResolvedValueOnce(0n);

			const result = await getRedemptionFeeInBold(0n);

			expect(result).toBe(0n);
		});
	});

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

	describe('formatRedemptionFee', () => {
		it('formats large fees with 2 decimals', () => {
			const fee = 50000000000000000000n; // 50 BOLD
			expect(formatRedemptionFee(fee)).toBe('50.00 BOLD');
		});

		it('formats fees between 1 and 100 with 2 decimals', () => {
			const fee = 12500000000000000000n; // 12.5 BOLD
			expect(formatRedemptionFee(fee)).toBe('12.50 BOLD');
		});

		it('formats small fees with 4 decimals', () => {
			const fee = 500000000000000000n; // 0.5 BOLD
			expect(formatRedemptionFee(fee)).toBe('0.5000 BOLD');
		});

		it('formats very small fees', () => {
			const fee = 1234000000000000n; // 0.001234 BOLD
			expect(formatRedemptionFee(fee)).toBe('0.0012 BOLD');
		});

		it('formats exactly 1 BOLD', () => {
			const fee = 1000000000000000000n; // 1 BOLD
			expect(formatRedemptionFee(fee)).toBe('1.00 BOLD');
		});
	});

	describe('MIN_REDEMPTION_RATE', () => {
		it('equals 0.5%', () => {
			expect(MIN_REDEMPTION_RATE).toBe(5000000000000000n);
			expect(redemptionRateToPercent(MIN_REDEMPTION_RATE)).toBe(0.5);
		});
	});

	describe('isMinimumRedemptionRate', () => {
		it('returns true for minimum rate', () => {
			expect(isMinimumRedemptionRate(MIN_REDEMPTION_RATE)).toBe(true);
		});

		it('returns true for rates below minimum', () => {
			// Rates shouldn't go below minimum, but test defensive handling
			expect(isMinimumRedemptionRate(4000000000000000n)).toBe(true);
		});

		it('returns false for rates above minimum', () => {
			expect(isMinimumRedemptionRate(6000000000000000n)).toBe(false);
			expect(isMinimumRedemptionRate(10000000000000000n)).toBe(false);
		});
	});

	describe('Error Handling', () => {
		it('propagates contract read errors for rate', async () => {
			mockReadContract.mockRejectedValueOnce(new Error('Network error'));

			await expect(getRedemptionRateWithDecay()).rejects.toThrow('Network error');
		});

		it('propagates contract read errors for fee', async () => {
			mockReadContract.mockRejectedValueOnce(new Error('Contract reverted'));

			await expect(getRedemptionFeeInBold(1000n)).rejects.toThrow('Contract reverted');
		});
	});
});
