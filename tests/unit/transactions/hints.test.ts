import { describe, it, expect, vi, beforeEach } from 'vitest';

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

let size: bigint;
const mockReadContract = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

vi.mock('#lib/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: (branchId: number, contractName: string) => ({
		address: `0x${contractName}${branchId}`,
		abi: []
	}),
	getProtocolContract: (contractName: string) => ({ address: `0x${contractName}`, abi: [] })
}));

import { getTroveOperationHints } from '#lib/transactions/hints.js';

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
