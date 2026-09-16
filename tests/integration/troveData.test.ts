/**
 * Integration tests for trove data utilities
 *
 * These tests verify that:
 * 1. getLatestTroveData calls TroveManager correctly
 * 2. All trove data fields are properly mapped
 * 3. Interest calculation utilities work correctly
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockReadContract = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

vi.mock('$lib/web3', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: { _testId: 'test-config' },
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		address: `0x${contractName}Branch${branchId}` as `0x${string}`,
		abi: [{ name: contractName }]
	})),
	getProtocolContract: vi.fn()
}));

// Import after mocks
import {
	getLatestTroveData,
	calculateYearlyInterest,
	formatAccruedInterest,
	type LatestTroveData
} from '$lib/transactions/troveData';
import { getBranchContract } from '$lib/web3';

describe('Trove Data Utilities', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('getLatestTroveData', () => {
		const mockTroveData = {
			entireDebt: 10000000000000000000000n, // 10,000 BOLD
			entireColl: 5000000000000000000n, // 5 ETH
			redistBoldDebtGain: 100000000000000000000n, // 100 BOLD
			redistCollGain: 50000000000000000n, // 0.05 ETH
			accruedInterest: 250000000000000000000n, // 250 BOLD
			recordedDebt: 9750000000000000000000n, // 9,750 BOLD
			annualInterestRate: 50000000000000000n, // 5%
			weightedRecordedDebt: 9000000000000000000000n,
			accruedBatchManagementFee: 10000000000000000000n, // 10 BOLD
			lastInterestRateAdjTime: 1704067200n // Unix timestamp
		};

		it('fetches trove data from TroveManager', async () => {
			mockReadContract.mockResolvedValueOnce(mockTroveData);

			const branchId = 0;
			const troveId = 12345n;

			const result = await getLatestTroveData(branchId, troveId);

			expect(result).toEqual(mockTroveData);
			expect(getBranchContract).toHaveBeenCalledWith(branchId, 'TroveManager');
			expect(mockReadContract).toHaveBeenCalledWith(
				{ _testId: 'test-config' },
				expect.objectContaining({
					functionName: 'getLatestTroveData',
					args: [troveId]
				})
			);
		});

		it('works with different branches', async () => {
			mockReadContract.mockResolvedValue(mockTroveData);

			// Test branch 0 (ETH)
			await getLatestTroveData(0, 100n);
			expect(getBranchContract).toHaveBeenCalledWith(0, 'TroveManager');

			// Test branch 1 (WSTETH)
			await getLatestTroveData(1, 200n);
			expect(getBranchContract).toHaveBeenCalledWith(1, 'TroveManager');

			// Test branch 2 (RETH)
			await getLatestTroveData(2, 300n);
			expect(getBranchContract).toHaveBeenCalledWith(2, 'TroveManager');
		});

		it('returns all expected fields', async () => {
			mockReadContract.mockResolvedValueOnce(mockTroveData);

			const result = await getLatestTroveData(0, 1n);

			// Verify all fields exist
			expect(result).toHaveProperty('entireDebt');
			expect(result).toHaveProperty('entireColl');
			expect(result).toHaveProperty('redistBoldDebtGain');
			expect(result).toHaveProperty('redistCollGain');
			expect(result).toHaveProperty('accruedInterest');
			expect(result).toHaveProperty('recordedDebt');
			expect(result).toHaveProperty('annualInterestRate');
			expect(result).toHaveProperty('weightedRecordedDebt');
			expect(result).toHaveProperty('accruedBatchManagementFee');
			expect(result).toHaveProperty('lastInterestRateAdjTime');
		});

		it('handles trove with zero accrued interest', async () => {
			const freshTrove = {
				...mockTroveData,
				accruedInterest: 0n,
				recordedDebt: 10000000000000000000000n,
				entireDebt: 10000000000000000000000n
			};
			mockReadContract.mockResolvedValueOnce(freshTrove);

			const result = await getLatestTroveData(0, 1n);

			expect(result.accruedInterest).toBe(0n);
			expect(result.entireDebt).toBe(result.recordedDebt);
		});

		it('handles trove with redistribution gains', async () => {
			const troveWithGains = {
				...mockTroveData,
				redistBoldDebtGain: 500000000000000000000n, // 500 BOLD from redistribution
				redistCollGain: 250000000000000000n // 0.25 ETH from redistribution
			};
			mockReadContract.mockResolvedValueOnce(troveWithGains);

			const result = await getLatestTroveData(1, 999n);

			expect(result.redistBoldDebtGain).toBe(500000000000000000000n);
			expect(result.redistCollGain).toBe(250000000000000000n);
		});
	});

	describe('calculateYearlyInterest', () => {
		it('calculates interest correctly for 5% rate', () => {
			const debt = 10000000000000000000000n; // 10,000 BOLD
			const rate = 50000000000000000n; // 5%

			const result = calculateYearlyInterest(debt, rate);

			// 10,000 * 0.05 = 500 BOLD
			expect(result).toBe(500000000000000000000n);
		});

		it('calculates interest correctly for 1% rate', () => {
			const debt = 1000000000000000000000n; // 1,000 BOLD
			const rate = 10000000000000000n; // 1%

			const result = calculateYearlyInterest(debt, rate);

			// 1,000 * 0.01 = 10 BOLD
			expect(result).toBe(10000000000000000000n);
		});

		it('calculates interest correctly for high rate (25%)', () => {
			const debt = 5000000000000000000000n; // 5,000 BOLD
			const rate = 250000000000000000n; // 25%

			const result = calculateYearlyInterest(debt, rate);

			// 5,000 * 0.25 = 1,250 BOLD
			expect(result).toBe(1250000000000000000000n);
		});

		it('returns zero for zero debt', () => {
			const result = calculateYearlyInterest(0n, 50000000000000000n);
			expect(result).toBe(0n);
		});

		it('returns zero for zero rate', () => {
			const result = calculateYearlyInterest(10000000000000000000000n, 0n);
			expect(result).toBe(0n);
		});

		it('handles very small debts', () => {
			const debt = 1000000000000000n; // 0.001 BOLD
			const rate = 100000000000000000n; // 10%

			const result = calculateYearlyInterest(debt, rate);

			// 0.001 * 0.10 = 0.0001 BOLD
			expect(result).toBe(100000000000000n);
		});
	});

	describe('formatAccruedInterest', () => {
		it('formats large interest with 2 decimals', () => {
			const interest = 12500000000000000000n; // 12.5 BOLD
			expect(formatAccruedInterest(interest)).toBe('12.50 BOLD');
		});

		it('formats medium interest with 4 decimals', () => {
			const interest = 500000000000000000n; // 0.5 BOLD
			expect(formatAccruedInterest(interest)).toBe('0.5000 BOLD');
		});

		it('formats small interest with 6 decimals', () => {
			const interest = 1234000000000000n; // 0.001234 BOLD
			expect(formatAccruedInterest(interest)).toBe('0.001234 BOLD');
		});

		it('formats zero interest', () => {
			expect(formatAccruedInterest(0n)).toBe('0.000000 BOLD');
		});

		it('formats exactly 1 BOLD', () => {
			const interest = 1000000000000000000n; // 1 BOLD
			expect(formatAccruedInterest(interest)).toBe('1.00 BOLD');
		});

		it('formats exactly 0.01 BOLD', () => {
			const interest = 10000000000000000n; // 0.01 BOLD
			expect(formatAccruedInterest(interest)).toBe('0.0100 BOLD');
		});
	});

	describe('Error Handling', () => {
		it('propagates contract read errors', async () => {
			mockReadContract.mockRejectedValueOnce(new Error('Trove not found'));

			await expect(getLatestTroveData(0, 99999n)).rejects.toThrow('Trove not found');
		});
	});
});
