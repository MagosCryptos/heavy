import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * An account's transactions not yet mined: the nonce a new one would take
 * (`pending`) less the one the chain has reached (`latest`)
 */

const ACCOUNT = '0x5555555555555555555555555555555555555555' as const;

const getTransactionCount = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	getTransactionCount: (...args: unknown[]) => getTransactionCount(...args)
}));

const { readWaitingTransactionCount } = await import('#lib/internals/web3/waitingTransactions.js');

/** Answer each block tag with its count, recording the order they were asked in */
function counts(byTag: { pending: number; latest: number }) {
	const asked: string[] = [];
	getTransactionCount.mockImplementation(
		async (_config, { blockTag }: { blockTag: 'pending' | 'latest' }) => {
			asked.push(blockTag);
			return byTag[blockTag];
		}
	);
	return asked;
}

beforeEach(() => {
	getTransactionCount.mockReset();
});

describe('readWaitingTransactionCount', () => {
	it('counts the transactions the mempool holds beyond what is mined', async () => {
		counts({ pending: 7, latest: 5 });

		expect(await readWaitingTransactionCount(ACCOUNT)).toBe(2);
		for (const call of getTransactionCount.mock.calls) {
			expect(call[1]).toMatchObject({ address: ACCOUNT });
		}
	});

	it('is 0 when everything sent is mined', async () => {
		counts({ pending: 5, latest: 5 });
		expect(await readWaitingTransactionCount(ACCOUNT)).toBe(0);
	});

	// A node whose mempool lags its chain
	it('is never below 0', async () => {
		counts({ pending: 4, latest: 5 });
		expect(await readWaitingTransactionCount(ACCOUNT)).toBe(0);
	});

	// Read the other way round, a transaction mined between the two reads
	// would be counted as still waiting
	it('reads the pending count before the mined one', async () => {
		const asked = counts({ pending: 5, latest: 5 });

		await readWaitingTransactionCount(ACCOUNT);

		expect(asked).toEqual(['pending', 'latest']);
	});

	it('throws when a count cannot be read', async () => {
		getTransactionCount.mockRejectedValue(new Error('RPC down'));
		await expect(readWaitingTransactionCount(ACCOUNT)).rejects.toThrow('RPC down');
	});
});
