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
	predictOpenUpfrontFeeFor
} from '#lib/internals/troves/fees.js';
import {
	secondsUntilRateAdjFree,
	withFeeHeadroom,
	INTEREST_RATE_ADJ_COOLDOWN_SECONDS
} from '#lib/internals/protocol/rules.js';
import { getProtocolContract } from '#lib/internals/web3/index.js';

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
				expect.anything(),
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

	describe('predictOpenUpfrontFeeFor', () => {
		const BORROWED = 1000n * 10n ** 18n;
		const RATE = 50000000000000000n; // 5%
		const BATCH = '0xbatchManager000000000000000000000000000' as `0x${string}`;

		it('uses the plain predictor for a self-managed rate', async () => {
			mockReadContract.mockResolvedValueOnce(11n);

			const result = await predictOpenUpfrontFeeFor(0, BORROWED, RATE, null);

			expect(result).toBe(11n);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictOpenTroveUpfrontFee',
					args: [0n, BORROWED, RATE]
				})
			);
		});

		it('uses the batch-aware predictor when joining a batch', async () => {
			// Joining a batch also carries the manager's accrued management fee,
			// so quoting it with the plain predictor under-reports the cost.
			mockReadContract.mockResolvedValueOnce(22n);

			const result = await predictOpenUpfrontFeeFor(2, BORROWED, RATE, BATCH);

			expect(result).toBe(22n);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'predictOpenTroveAndJoinBatchUpfrontFee',
					args: [2n, BORROWED, BATCH]
				})
			);
		});
	});

	describe('secondsUntilRateAdjFree', () => {
		const NOW = 1_700_000_000n;

		it('is null while the last adjustment time is unknown', () => {
			// Guessing "free" here would tell the user a fee-charging change costs
			// nothing; the readout stays blank until the on-chain read lands.
			expect(secondsUntilRateAdjFree(null, NOW)).toBe(null);
		});

		it('counts down the remaining cooldown', () => {
			const lastAdj = NOW - 24n * 60n * 60n; // one day ago
			expect(secondsUntilRateAdjFree(lastAdj, NOW)).toBe(
				INTEREST_RATE_ADJ_COOLDOWN_SECONDS - 24n * 60n * 60n
			);
		});

		it('is 0 once the cooldown has elapsed', () => {
			const lastAdj = NOW - INTEREST_RATE_ADJ_COOLDOWN_SECONDS;
			expect(secondsUntilRateAdjFree(lastAdj, NOW)).toBe(0n);
		});

		it('is 0 well past the cooldown rather than going negative', () => {
			const lastAdj = NOW - 100n * 24n * 60n * 60n;
			expect(secondsUntilRateAdjFree(lastAdj, NOW)).toBe(0n);
		});

		it('is the full window at the instant of a change', () => {
			expect(secondsUntilRateAdjFree(NOW, NOW)).toBe(INTEREST_RATE_ADJ_COOLDOWN_SECONDS);
		});
	});

	describe('withFeeHeadroom', () => {
		it('adds 10% over the predicted fee', () => {
			expect(withFeeHeadroom(1000n)).toBe(1100n);
		});

		it('keeps zero at zero, so a free change stays capped at free', () => {
			expect(withFeeHeadroom(0n)).toBe(0n);
		});

		it('rounds down rather than up on an odd amount', () => {
			expect(withFeeHeadroom(5n)).toBe(5n); // 5 * 110 / 100 = 5.5 -> 5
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
