import { describe, it, expect, vi, beforeEach } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';

/**
 * Insert-position hints. The old tests checked only that some object came
 * back, so a wrong branch id in getApproxHint (hints from another branch's
 * list: the insert walks further and costs more gas, or runs out) survived
 * the whole suite. These pin each read's contract and arguments.
 */

const RATE = 55n * 10n ** 15n; // 5.5%
const APPROX = 0x1234n;
const UPPER = 0xaaaan;
const LOWER = 0xbbbbn;
const BATCH_RATE = 7n * 10n ** 16n; // 7%, the batch manager's
const MANAGER = '0x00000000000000000000000000000000000000b1' as const;

let size: bigint;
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
	wagmiConfig: {},
	getBranchContract: (branchId: number, contractName: string) => ({
		address: `0x${contractName}${branchId}`,
		abi: []
	}),
	getProtocolContract: (contractName: string) => ({ address: `0x${contractName}`, abi: [] })
}));

import { getOpenTroveHints, getTroveOperationHints } from '#lib/internals/troves/hints.js';

/** Each read as [contract address, function, args] */
function reads() {
	return mockReadContract.mock.calls.map(([, call]) => [
		call.address,
		call.functionName,
		call.args
	]);
}

describe('getTroveOperationHints', () => {
	beforeEach(() => {
		mockReadContract.mockReset();
		size = 100n;
		mockReadContract.mockImplementation(async (_config, { functionName }) => {
			if (functionName === 'getSize') return size;
			if (functionName === 'getApproxHint') return [APPROX, 7n, 99n];
			if (functionName === 'findInsertPosition') return [UPPER, LOWER];
			if (functionName === 'getLatestBatchData') return { annualInterestRate: BATCH_RATE };
			throw new Error(`unexpected read: ${functionName}`);
		});
	});

	it("reads the branch's list and asks HintHelpers about that branch", async () => {
		const hints = await getTroveOperationHints(2, RATE);

		expect(reads()).toEqual([
			['0xSortedTroves2', 'getSize', undefined],
			// 10 * ceil(sqrt(100)) trials, seed 42 (the reference frontend's)
			['0xHintHelpers', 'getApproxHint', [2n, RATE, 100n, 42n]],
			['0xSortedTroves2', 'findInsertPosition', [RATE, APPROX, APPROX]]
		]);
		expect(hints).toEqual({ upperHint: UPPER, lowerHint: LOWER });
	});

	it('scales the trials with the square root of the list size, rounded up', async () => {
		const trialsFor = async (n: bigint) => {
			size = n;
			await aBlockLater();
			mockReadContract.mockClear();
			await getTroveOperationHints(0, RATE);
			return mockReadContract.mock.calls[1]![1].args[2];
		};

		expect(await trialsFor(10_000n)).toBe(1000n);
		expect(await trialsFor(50n)).toBe(80n); // sqrt(50) = 7.07
		expect(await trialsFor(1n)).toBe(10n);
		expect(await trialsFor(0n)).toBe(0n);
	});

	it('uses branch 0 for the ETH branch, not a default', async () => {
		await getTroveOperationHints(0, RATE);

		expect(reads().map(([address, fn, args]) => [address, fn, args?.[0]])).toEqual([
			['0xSortedTroves0', 'getSize', undefined],
			['0xHintHelpers', 'getApproxHint', 0n],
			['0xSortedTroves0', 'findInsertPosition', RATE]
		]);
	});
});

// A trove joining a batch is inserted at the batch's rate, whatever the form holds
describe('getOpenTroveHints', () => {
	beforeEach(() => {
		mockReadContract.mockReset();
		mockReadContract.mockImplementation(async (_config, { functionName }) => {
			if (functionName === 'getSize') return 100n;
			if (functionName === 'getApproxHint') return [APPROX, 7n, 99n];
			if (functionName === 'findInsertPosition') return [UPPER, LOWER];
			if (functionName === 'getLatestBatchData') return { annualInterestRate: BATCH_RATE };
			throw new Error(`unexpected read: ${functionName}`);
		});
	});

	it('hints at the rate the trove sets when it joins no batch', async () => {
		const hints = await getOpenTroveHints(1, RATE);

		expect(reads()).toEqual([
			['0xSortedTroves1', 'getSize', undefined],
			['0xHintHelpers', 'getApproxHint', [1n, RATE, 100n, 42n]],
			['0xSortedTroves1', 'findInsertPosition', [RATE, APPROX, APPROX]]
		]);
		expect(hints).toEqual({ upperHint: UPPER, lowerHint: LOWER });
	});

	it('hints at the batch’s own rate, read from the branch’s TroveManager', async () => {
		await getOpenTroveHints(1, RATE, MANAGER);

		expect(reads()).toEqual([
			['0xTroveManager1', 'getLatestBatchData', [MANAGER]],
			['0xSortedTroves1', 'getSize', undefined],
			['0xHintHelpers', 'getApproxHint', [1n, BATCH_RATE, 100n, 42n]],
			['0xSortedTroves1', 'findInsertPosition', [BATCH_RATE, APPROX, APPROX]]
		]);
	});
});
