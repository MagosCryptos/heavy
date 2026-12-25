import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Any account's stake, for the account page. It was read only into the
 * governance state object, for the connected wallet.
 */

const VIEWED = '0x3333333333333333333333333333333333333333' as const;
const INITIATIVE = '0x4444444444444444444444444444444444444444' as const;
const WAD = 10n ** 18n;

const readContract = vi.fn();
const readContracts = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	readContract: (...args: unknown[]) => readContract(...args),
	multicall: (...args: unknown[]) => readContracts(...args)
}));

const { readGovernanceUserState } = await import('#lib/internals/governance/userState.js');

beforeEach(() => {
	readContract.mockReset().mockResolvedValue([10n * WAD, 100n, 5n * WAD, 50n]);
	readContracts.mockReset().mockResolvedValue([]);
});

describe('readGovernanceUserState', () => {
	it("reads the stake of the account it's given", async () => {
		const state = await readGovernanceUserState(VIEWED, []);

		expect(readContract).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ functionName: 'userStates', args: [VIEWED] })
		);
		expect(state).toMatchObject({ stakedLQTY: 15n * WAD, stakedOffset: 150n, allocations: [] });
	});

	it("reads the account's votes on the initiatives given", async () => {
		readContracts.mockResolvedValue([{ status: 'success', result: [5n * WAD, 50n, 0n, 0n, 0n] }]);

		const state = await readGovernanceUserState(VIEWED, [INITIATIVE]);

		expect(readContracts.mock.calls[0]![1].contracts[0].args).toEqual([VIEWED, INITIATIVE]);
		expect(state.allocations).toEqual([
			{ initiative: INITIATIVE, voteLQTY: 5n * WAD, voteOffset: 50n, vetoLQTY: 0n, vetoOffset: 0n }
		]);
	});

	it('reads no votes when there are no initiatives to read them on', async () => {
		await readGovernanceUserState(VIEWED, []);

		expect(readContracts).not.toHaveBeenCalled();
	});

	it('throws when a vote could not be read, rather than leave it out as unallocated', async () => {
		readContracts.mockResolvedValue([{ status: 'failure', error: new Error('rpc') }]);

		await expect(readGovernanceUserState(VIEWED, [INITIATIVE])).rejects.toThrow(
			'Failed to read vote allocations'
		);
	});
});
