import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * An account's transactions not yet mined: the nonce a new one would take
 * (`pending`) less the one the chain has reached (`latest`), kept across
 * counts, since each reading can come from another node behind the RPC
 */

const ACCOUNT = '0x5555555555555555555555555555555555555555' as const;
const HASH = ('0x' + 'ab'.repeat(32)) as `0x${string}`;

const getTransactionCount = vi.fn();
const getTransaction = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: () => undefined,
	getTransactionCount: (...args: unknown[]) => getTransactionCount(...args),
	getTransaction: (...args: unknown[]) => getTransaction(...args)
}));

let reader: typeof import('#lib/internals/web3/waitingTransactions.js');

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

/** Count once, with the node answering these */
function countWith(byTag: { pending: number; latest: number }) {
	counts(byTag);
	return reader.readWaitingTransactionCount(ACCOUNT);
}

beforeEach(async () => {
	getTransactionCount.mockReset();
	getTransaction.mockReset();
	// What it has seen is kept for the page's life: each test starts afresh
	vi.resetModules();
	reader = await import('#lib/internals/web3/waitingTransactions.js');
});

describe('readWaitingTransactionCount', () => {
	it('counts the transactions the mempool holds beyond what is mined', async () => {
		expect(await countWith({ pending: 7, latest: 5 })).toBe(2);
		for (const call of getTransactionCount.mock.calls) {
			expect(call[1]).toMatchObject({ address: ACCOUNT });
		}
	});

	it('is 0 when everything sent is mined', async () => {
		expect(await countWith({ pending: 5, latest: 5 })).toBe(0);
	});

	// A node whose mempool lags its chain
	it('is never below 0', async () => {
		expect(await countWith({ pending: 4, latest: 5 })).toBe(0);
	});

	// Read the other way round, a transaction mined between the two reads
	// would be counted as still waiting
	it('reads the pending count before the mined one', async () => {
		const asked = counts({ pending: 5, latest: 5 });

		await reader.readWaitingTransactionCount(ACCOUNT);

		expect(asked).toEqual(['pending', 'latest']);
	});

	it('throws when a count cannot be read', async () => {
		getTransactionCount.mockRejectedValue(new Error('RPC down'));
		await expect(reader.readWaitingTransactionCount(ACCOUNT)).rejects.toThrow('RPC down');
	});

	// A node a block behind still holds a just-mined transaction as pending
	it('does not count again a transaction a node behind still holds, once one was seen mined', async () => {
		expect(await countWith({ pending: 6, latest: 6 })).toBe(0);

		expect(await countWith({ pending: 6, latest: 5 })).toBe(0);
	});

	// A stuck transaction is often missing from some nodes' mempools: one that
	// never heard of it says nothing is waiting, and the hold ended on that
	it('keeps counting a transaction seen waiting until the chain has mined it', async () => {
		expect(await countWith({ pending: 7, latest: 6 })).toBe(1);

		expect(await countWith({ pending: 6, latest: 6 })).toBe(1);
		expect(await countWith({ pending: 8, latest: 6 })).toBe(2);
		expect(await countWith({ pending: 8, latest: 7 })).toBe(1);
		expect(await countWith({ pending: 8, latest: 8 })).toBe(0);
	});

	it('keeps what it has seen for each account apart', async () => {
		expect(await countWith({ pending: 7, latest: 6 })).toBe(1);
		counts({ pending: 3, latest: 3 });

		expect(
			await reader.readWaitingTransactionCount('0x6666666666666666666666666666666666666666')
		).toBe(0);
	});

	describe('after a transaction of its own was mined', () => {
		// The flow after one that just landed was held behind that one, by a node
		// that hadn't seen its block yet
		it('does not count it, whatever a node behind says', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			reader.noteMinedTransaction(ACCOUNT, HASH);

			expect(await countWith({ pending: 6, latest: 5 })).toBe(0);
			expect(getTransaction).toHaveBeenCalledWith(expect.anything(), { hash: HASH });
		});

		// A receipt names its sender checksummed, and a wallet may give the
		// account in lower case
		it('takes the account in either letter case as the same one', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			reader.noteMinedTransaction('0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD', HASH);
			counts({ pending: 6, latest: 5 });

			expect(
				await reader.readWaitingTransactionCount('0xabcdefabcdefabcdefabcdefabcdefabcdefabcd')
			).toBe(0);
		});

		it('reads its nonce once', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			reader.noteMinedTransaction(ACCOUNT, HASH);

			await countWith({ pending: 6, latest: 6 });
			await countWith({ pending: 6, latest: 6 });

			expect(getTransaction).toHaveBeenCalledTimes(1);
		});

		it('counts without its nonce when that can’t be read, and reads it at the next count', async () => {
			getTransaction.mockRejectedValueOnce(new Error('not found'));
			reader.noteMinedTransaction(ACCOUNT, HASH);

			expect(await countWith({ pending: 6, latest: 5 })).toBe(1);
			getTransaction.mockResolvedValue({ nonce: 5 });
			expect(await countWith({ pending: 6, latest: 5 })).toBe(0);
		});
	});
});
