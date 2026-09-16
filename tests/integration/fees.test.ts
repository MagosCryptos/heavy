/**
 * Integration tests for upfront fee prediction utilities
 *
 * These tests verify that:
 * 1. Fee prediction functions call the HintHelpers contract correctly
 * 2. Different branch IDs are handled properly
 * 3. Results are returned in the expected format
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockReadContract = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

vi.mock('$lib/web3', () => ({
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
	predictOpenTroveUpfrontFee,
	predictOpenTroveAndJoinBatchUpfrontFee,
	predictAdjustTroveUpfrontFee,
	predictAdjustInterestRateUpfrontFee,
	predictJoinBatchUpfrontFee,
	predictRemoveFromBatchUpfrontFee,
	formatFeeAsPercentage,
	formatFeeAmount
} from '$lib/transactions/fees';
import { getProtocolContract } from '$lib/web3';

describe('Upfront Fee Prediction', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('predictOpenTroveUpfrontFee', () => {
		it('calls HintHelpers with correct parameters', async () => {
			const expectedFee = 50000000000000000n; // 0.05 BOLD
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const branchId = 0;
			const borrowedAmount = 1000000000000000000000n; // 1000 BOLD
			const interestRate = 50000000000000000n; // 5%

			const result = await predictOpenTroveUpfrontFee(branchId, borrowedAmount, interestRate);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledTimes(1);
			expect(mockReadContract).toHaveBeenCalledWith(
				{ _testId: 'test-config' },
				expect.objectContaining({
					functionName: 'predictOpenTroveUpfrontFee',
					args: [BigInt(branchId), borrowedAmount, interestRate]
				})
			);
		});

		it('works with different branches', async () => {
			mockReadContract.mockResolvedValue(100000000000000000n);

			// Test each branch
			for (const branchId of [0, 1, 2] as const) {
				await predictOpenTroveUpfrontFee(branchId, 1000n, 50000000000000000n);
			}

			expect(mockReadContract).toHaveBeenCalledTimes(3);
		});

		it('uses HintHelpers contract', async () => {
			mockReadContract.mockResolvedValueOnce(0n);

			await predictOpenTroveUpfrontFee(0, 1000n, 50000000000000000n);

			expect(getProtocolContract).toHaveBeenCalledWith('HintHelpers');
		});
	});

	describe('predictOpenTroveAndJoinBatchUpfrontFee', () => {
		it('calls HintHelpers with batch address', async () => {
			const expectedFee = 75000000000000000n;
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const batchAddress = '0x1234567890123456789012345678901234567890' as `0x${string}`;
			const result = await predictOpenTroveAndJoinBatchUpfrontFee(0, 1000n, batchAddress);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictOpenTroveAndJoinBatchUpfrontFee',
					args: [0n, 1000n, batchAddress]
				})
			);
		});
	});

	describe('predictAdjustTroveUpfrontFee', () => {
		it('calls HintHelpers with trove ID and debt increase', async () => {
			const expectedFee = 25000000000000000n;
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const troveId = 12345n;
			const debtIncrease = 500000000000000000000n; // 500 BOLD

			const result = await predictAdjustTroveUpfrontFee(1, troveId, debtIncrease);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictAdjustTroveUpfrontFee',
					args: [1n, troveId, debtIncrease]
				})
			);
		});

		it('returns zero fee for zero debt increase', async () => {
			mockReadContract.mockResolvedValueOnce(0n);

			const result = await predictAdjustTroveUpfrontFee(0, 123n, 0n);

			expect(result).toBe(0n);
		});
	});

	describe('predictAdjustInterestRateUpfrontFee', () => {
		it('calls HintHelpers with new interest rate', async () => {
			const expectedFee = 10000000000000000n;
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const troveId = 99999n;
			const newRate = 75000000000000000n; // 7.5%

			const result = await predictAdjustInterestRateUpfrontFee(2, troveId, newRate);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictAdjustInterestRateUpfrontFee',
					args: [2n, troveId, newRate]
				})
			);
		});
	});

	describe('predictJoinBatchUpfrontFee', () => {
		it('calls HintHelpers for batch join fee', async () => {
			const expectedFee = 30000000000000000n;
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const batchAddress = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd' as `0x${string}`;
			const result = await predictJoinBatchUpfrontFee(0, 555n, batchAddress);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictJoinBatchInterestRateUpfrontFee',
					args: [0n, 555n, batchAddress]
				})
			);
		});
	});

	describe('predictRemoveFromBatchUpfrontFee', () => {
		it('calls HintHelpers for batch removal fee', async () => {
			const expectedFee = 20000000000000000n;
			mockReadContract.mockResolvedValueOnce(expectedFee);

			const newRate = 60000000000000000n; // 6%
			const result = await predictRemoveFromBatchUpfrontFee(1, 777n, newRate);

			expect(result).toBe(expectedFee);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictRemoveFromBatchUpfrontFee',
					args: [1n, 777n, newRate]
				})
			);
		});
	});

	describe('Formatting Utilities', () => {
		describe('formatFeeAsPercentage', () => {
			it('calculates fee as percentage of debt', () => {
				const fee = 5000000000000000000n; // 5 BOLD
				const debt = 1000000000000000000000n; // 1000 BOLD

				const result = formatFeeAsPercentage(fee, debt);

				expect(result).toBe(0.5); // 0.5%
			});

			it('returns 0 for zero debt', () => {
				expect(formatFeeAsPercentage(100n, 0n)).toBe(0);
			});

			it('handles small fees', () => {
				const fee = 1000000000000000n; // 0.001 BOLD
				const debt = 1000000000000000000000n; // 1000 BOLD

				const result = formatFeeAsPercentage(fee, debt);

				expect(result).toBeCloseTo(0.0001, 6);
			});
		});

		describe('formatFeeAmount', () => {
			it('formats large fees with 2 decimals', () => {
				const fee = 12500000000000000000n; // 12.5 BOLD
				expect(formatFeeAmount(fee)).toBe('12.50 BOLD');
			});

			it('formats small fees with 4 decimals', () => {
				const fee = 500000000000000000n; // 0.5 BOLD
				expect(formatFeeAmount(fee)).toBe('0.5000 BOLD');
			});

			it('formats very small fees', () => {
				const fee = 1234000000000000n; // 0.001234 BOLD
				expect(formatFeeAmount(fee)).toBe('0.0012 BOLD');
			});

			it('formats zero fee', () => {
				expect(formatFeeAmount(0n)).toBe('0.0000 BOLD');
			});
		});
	});

	describe('Error Handling', () => {
		it('propagates contract read errors', async () => {
			mockReadContract.mockRejectedValueOnce(new Error('Contract call failed'));

			await expect(predictOpenTroveUpfrontFee(0, 1000n, 50000000000000000n)).rejects.toThrow(
				'Contract call failed'
			);
		});
	});
});
