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

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: expect.anything(),
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		address: `0x${contractName}Branch${branchId}` as `0x${string}`,
		abi: [{ name: contractName }]
	})),
	getProtocolContract: vi.fn()
}));

// Import after mocks
import { getLatestTroveData, getTroveBatchManager } from '#lib/internals/troves/troveData.js';
import { getBranchContract } from '#lib/internals/web3/index.js';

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
				expect.anything(),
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

	describe('getTroveBatchManager', () => {
		it('reads interestBatchManagerOf from BorrowerOperations', async () => {
			mockReadContract.mockResolvedValueOnce('0x0000000000000000000000000000000000000000');

			await getTroveBatchManager(2, 777n);

			expect(getBranchContract).toHaveBeenCalledWith(2, 'BorrowerOperations');
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'interestBatchManagerOf',
					args: [777n]
				})
			);
		});

		it('returns null for a trove that manages its own rate', async () => {
			mockReadContract.mockResolvedValueOnce('0x0000000000000000000000000000000000000000');

			expect(await getTroveBatchManager(0, 1n)).toBe(null);
		});

		it('returns the manager lowercased, as the subgraph reports it', async () => {
			mockReadContract.mockResolvedValueOnce('0xAbCdEf0123456789aBcDeF0123456789AbCdEf01');

			expect(await getTroveBatchManager(0, 1n)).toBe('0xabcdef0123456789abcdef0123456789abcdef01');
		});
	});

	describe('Error Handling', () => {
		it('propagates contract read errors', async () => {
			mockReadContract.mockRejectedValueOnce(new Error('Trove not found'));

			await expect(getLatestTroveData(0, 99999n)).rejects.toThrow('Trove not found');
		});
	});
});
