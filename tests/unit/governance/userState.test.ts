import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Any account's stake, for the account page. It was read only into the
 * governance store, for the connected wallet.
 */

const VIEWED = '0x3333333333333333333333333333333333333333' as const;
const INITIATIVE = '0x4444444444444444444444444444444444444444' as const;
const WAD = 10n ** 18n;

const readContract = vi.fn();
const readContracts = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	readContract: (...args: unknown[]) => readContract(...args),
	readContracts: (...args: unknown[]) => readContracts(...args)
}));

const { readGovernanceUserState, votingPower, votingPowerShare } =
	await import('#lib/governance/userState.js');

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

describe('votingPowerShare', () => {
	it('is the stake’s voting power over all staked voting power at that instant', () => {
		// 10 LQTY staked since t=0 of 40 staked since t=0
		const share = votingPowerShare(
			{ stakedLQTY: 10n * WAD, stakedOffset: 0n },
			{ lqty: 40n * WAD, offset: 0n },
			1000n
		);
		expect(share).toBe(0.25);
	});

	it('is null when nothing is staked', () => {
		expect(
			votingPowerShare({ stakedLQTY: 0n, stakedOffset: 0n }, { lqty: 0n, offset: 0n }, 1000n)
		).toBeNull();
	});
});

describe('votingPower', () => {
	it('is the stake times the time, less the offset', () => {
		const stakedLQTY = 1000n * WAD;
		const offset = 500n * WAD;
		const timestamp = 1_700_000_000n;

		expect(votingPower(stakedLQTY, offset, timestamp)).toBe(stakedLQTY * timestamp - offset);
	});

	it('is nothing for nothing staked', () => {
		expect(votingPower(0n, 0n, 1_700_000_000n)).toBe(0n);
	});
});
