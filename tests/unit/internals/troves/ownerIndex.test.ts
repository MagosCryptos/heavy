import { describe, it, expect, vi, beforeEach } from 'vitest';
import { succeeded } from '../../../mocks/wagmiAnswers.js';

const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: () => undefined,
	readContracts: async (...args: unknown[]) => succeeded(await mockReadContracts(...args))
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: (branchId: number, name: string) => ({
		address: `0x${name}${branchId}`,
		abi: []
	})
}));

import { findFreeOwnerIndex, getZapperTroveId } from '#lib/internals/troves/ownerIndex.js';

// The mainnet ETH-branch zapper (LeverageWETHZapper)
const ETH_ZAPPER = '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3' as const;
const OWNER = '0x1234567890123456789012345678901234567890' as const;

// TroveManager.Status: 0 nonExistent, 1 active, 2 closedByOwner,
// 3 closedByLiquidation, 4 zombie
const NON_EXISTENT = 0;
const ACTIVE = 1;
const CLOSED = 2;

describe('getZapperTroveId', () => {
	// Real troves opened through the mainnet ETH zapper, read from the subgraph
	it.each([
		[
			0n,
			'0xf06016d822943c42e3cb7fc3a6a3b1889c1045f8',
			'0xe20dc5bba8e38653b7cfed33e84d6571a87aa54a4a6dcc9b65346c8a32c617ca'
		],
		[
			2n,
			'0xdda8901508211dfd3a2a912feb0b913a6558c113',
			'0xaac1da9663c971a81aa4b684f40559348b8ba819933280b6389bd83c7f154b9f'
		]
	] as const)('derives the on-chain id of the trove at index %s', (index, owner, troveId) => {
		expect(getZapperTroveId(ETH_ZAPPER, owner, index)).toBe(BigInt(troveId));
	});
});

describe('findFreeOwnerIndex', () => {
	beforeEach(() => {
		mockReadContracts.mockReset();
	});

	it('returns 0 for an owner who has never opened a trove', async () => {
		mockReadContracts.mockResolvedValueOnce(Array(8).fill(NON_EXISTENT));

		await expect(findFreeOwnerIndex(0, ETH_ZAPPER, OWNER)).resolves.toBe(0);
	});

	it('skips indexes whose trove was closed as well as live ones', async () => {
		// A closed trove still exists: reopening its id reverts TroveExists
		mockReadContracts.mockResolvedValueOnce([
			CLOSED,
			ACTIVE,
			NON_EXISTENT,
			...Array(5).fill(NON_EXISTENT)
		]);

		await expect(findFreeOwnerIndex(0, ETH_ZAPPER, OWNER)).resolves.toBe(2);
	});

	it("reads each index's trove status from the branch's TroveManager", async () => {
		mockReadContracts.mockResolvedValueOnce(Array(8).fill(NON_EXISTENT));

		await findFreeOwnerIndex(1, ETH_ZAPPER, OWNER);

		const { contracts } = mockReadContracts.mock.calls[0]![1];
		expect(contracts).toHaveLength(8);
		contracts.forEach((c: { address: string; functionName: string; args: bigint[] }, i: number) => {
			expect(c.address).toBe('0xTroveManager1');
			expect(c.functionName).toBe('getTroveStatus');
			expect(c.args).toEqual([getZapperTroveId(ETH_ZAPPER, OWNER, BigInt(i))]);
		});
	});

	it('looks past the first eight indexes when they are all taken', async () => {
		mockReadContracts
			.mockResolvedValueOnce(Array(8).fill(ACTIVE))
			.mockResolvedValueOnce([
				ACTIVE,
				CLOSED,
				ACTIVE,
				NON_EXISTENT,
				...Array(4).fill(NON_EXISTENT)
			]);

		await expect(findFreeOwnerIndex(0, ETH_ZAPPER, OWNER)).resolves.toBe(11);

		const second = mockReadContracts.mock.calls[1]![1].contracts;
		expect(second[0].args).toEqual([getZapperTroveId(ETH_ZAPPER, OWNER, 8n)]);
	});

	it('gives up after 64 indexes', async () => {
		mockReadContracts.mockResolvedValue(Array(8).fill(ACTIVE));

		await expect(findFreeOwnerIndex(0, ETH_ZAPPER, OWNER)).rejects.toThrow(/No free trove index/);
		expect(mockReadContracts).toHaveBeenCalledTimes(8);
	});

	it('propagates a failed read instead of guessing an index', async () => {
		mockReadContracts.mockRejectedValueOnce(new Error('rpc down'));

		await expect(findFreeOwnerIndex(0, ETH_ZAPPER, OWNER)).rejects.toThrow('rpc down');
	});
});
