import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Any account's stability-pool deposits, for the account page. The only
 * reader read the connected wallet's, into the positions state object.
 */

const VIEWED = '0x2222222222222222222222222222222222222222' as const;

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
	multicall: (...args: unknown[]) => readContracts(...args)
}));

const { readEarnPositions } = await import('#lib/internals/earn/positions.js');

const ok = (result: bigint) => ({ status: 'success', result });

beforeEach(() => {
	readContracts.mockReset();
});

describe('readEarnPositions', () => {
	it("reads every pool for the account it's given", async () => {
		readContracts.mockImplementation(async () => [ok(5n), ok(1n), ok(2n), ok(3n), ok(5n)]);

		const positions = await readEarnPositions(VIEWED);

		expect(readContracts).toHaveBeenCalledTimes(3);
		for (const [, { contracts }] of readContracts.mock.calls) {
			for (const contract of contracts) expect(contract.args).toEqual([VIEWED]);
		}
		expect(positions.map((p) => p.symbol)).toEqual(['ETH', 'WSTETH', 'RETH']);
		// The claimable gain includes what a compound stashed
		expect(positions[0]).toMatchObject({ deposit: 5n, collGain: 4n, yieldGain: 2n });
	});

	it('throws when a read fails, rather than showing no deposit', async () => {
		readContracts.mockImplementation(async () => [
			{ status: 'failure', error: new Error('429') },
			ok(0n),
			ok(0n),
			ok(0n),
			ok(0n)
		]);

		await expect(readEarnPositions(VIEWED)).rejects.toThrow();
	});
});
