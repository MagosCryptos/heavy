import { describe, it, expect, vi, beforeEach } from 'vitest';
import { config, configure } from '#lib/web3state/config.js';
import { noteMinedTransaction } from '#lib/web3state/nonces.js';
import { valueOfWaiting } from '#lib/web3state/waitingTransactions.js';
import { tellSending } from '../../mocks/sending.js';

/**
 * An account's transactions not yet mined: the nonce a new one would take
 * (`pending`) less the one the chain has reached (`latest`), kept across
 * counts, since each reading can come from another node behind the RPC. When
 * it is counted, and what follows a landing, is waitingTable.svelte.test.ts's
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

/** The account's count, as whoever acts on it asks */
const ask = (account: `0x${string}` = ACCOUNT) => valueOfWaiting(() => account).freshValue();
const receiptOf = (hash: `0x${string}`, from: `0x${string}` = ACCOUNT) => ({
	from,
	transactionHash: hash
});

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
	return ask();
}

beforeEach(async () => {
	getTransactionCount.mockReset();
	getTransaction.mockReset();
	await tellSending();
});

describe('the count of waiting transactions', () => {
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

		await ask();

		expect(asked).toEqual(['pending', 'latest']);
	});

	it('throws when a count cannot be read', async () => {
		getTransactionCount.mockRejectedValue(new Error('RPC down'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(ask()).rejects.toThrow('RPC down');
		logged.mockRestore();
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

		expect(await ask('0x6666666666666666666666666666666666666666')).toBe(0);
	});

	// A nonce is of one chain: the same account has others on another
	it('keeps what it has seen on each chain apart, and asks the chain the app reads', async () => {
		expect(await countWith({ pending: 7, latest: 6 })).toBe(1);
		const { chain } = config;
		configure({ chain: { id: () => 10 } });
		try {
			getTransactionCount.mockClear();
			getTransaction.mockResolvedValue({ nonce: 2 });
			noteMinedTransaction(receiptOf(HASH));
			expect(await countWith({ pending: 3, latest: 3 })).toBe(0);
			const asked = [...getTransactionCount.mock.calls, ...getTransaction.mock.calls];
			expect(asked.map(([, request]) => request.chainId)).toEqual([10, 10, 10]);
		} finally {
			configure({ chain });
		}

		expect(await countWith({ pending: 7, latest: 6 })).toBe(1);
	});

	describe('after a transaction of its own was mined', () => {
		// The flow after one that just landed was held behind that one, by a node
		// that hadn't seen its block yet
		it('does not count it, whatever a node behind says', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(receiptOf(HASH));

			expect(await countWith({ pending: 6, latest: 5 })).toBe(0);
			expect(getTransaction).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ hash: HASH })
			);
		});

		// A receipt names its sender checksummed, and a wallet may give the
		// account in lower case
		it('takes the account in either letter case as the same one', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(receiptOf(HASH, '0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD'));
			counts({ pending: 6, latest: 5 });

			expect(await ask('0xabcdefabcdefabcdefabcdefabcdefabcdefabcd')).toBe(0);
		});

		it('reads its nonce once', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(receiptOf(HASH));

			await countWith({ pending: 6, latest: 6 });
			await countWith({ pending: 6, latest: 6 });

			expect(getTransaction).toHaveBeenCalledTimes(1);
		});

		it('counts without its nonce when that can’t be read, and reads it at the next count', async () => {
			getTransaction.mockRejectedValueOnce(new Error('not found'));
			noteMinedTransaction(receiptOf(HASH));

			expect(await countWith({ pending: 6, latest: 5 })).toBe(1);
			getTransaction.mockResolvedValue({ nonce: 5 });
			expect(await countWith({ pending: 6, latest: 5 })).toBe(0);
		});
	});
});
