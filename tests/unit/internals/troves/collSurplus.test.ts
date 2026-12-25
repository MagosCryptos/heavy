import { describe, it, expect, vi, beforeEach } from 'vitest';

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;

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
	})
}));

import { readCollateralSurplus } from '#lib/internals/troves/collSurplus.js';

describe('readCollateralSurplus', () => {
	beforeEach(() => {
		mockReadContract.mockReset();
	});

	it("reads the account's surplus from the branch's CollSurplusPool", async () => {
		mockReadContract.mockResolvedValueOnce(5n * 10n ** 17n);

		expect(await readCollateralSurplus(2, ACCOUNT)).toBe(5n * 10n ** 17n);
		expect(mockReadContract.mock.calls.at(-1)?.[1]).toMatchObject({
			address: '0xCollSurplusPool2',
			functionName: 'getCollateral',
			args: [ACCOUNT]
		});
	});

	it('lets a failed read through, rather than reading it as no surplus', async () => {
		mockReadContract.mockRejectedValueOnce(new Error('429'));

		await expect(readCollateralSurplus(0, ACCOUNT)).rejects.toThrow('429');
	});
});
