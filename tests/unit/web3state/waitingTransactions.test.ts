import { describe, it, expect, vi, beforeEach } from 'vitest';
import { config, configure } from '#lib/web3state/config.js';
import { onInvalidate } from '#lib/web3state/invalidation.js';
import { noteMinedTransaction } from '#lib/web3state/nonces.js';
import { minedFloor } from '#lib/web3state/position.js';
import { show } from '#lib/web3state/testing.svelte.js';
import { valueOfWaiting, waitingTransactions } from '#lib/web3state/waitingTransactions.js';
import { tellSending } from '../../mocks/sending.js';
import { settled } from '../../mocks/settled.js';

/**
 * An account's transactions not yet mined: the nonce a new one would take
 * (`pending`) less the one the chain has reached at the block the reads are
 * made at, kept across counts, since each reading can come from another node
 * behind the RPC. When it is counted, and what follows a landing, is
 * waitingTable.svelte.test.ts's
 */

const HEAD = vi.hoisted(() => `0x${'0'.repeat(63)}1` as const);
const ACCOUNT = '0x5555555555555555555555555555555555555555' as const;
const HASH = ('0x' + 'ab'.repeat(32)) as `0x${string}`;

const getTransactionCount = vi.fn();
const getTransaction = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({ number: 1n, hash: HEAD }),
	getTransactionCount: (...args: unknown[]) => getTransactionCount(...args),
	getTransaction: (...args: unknown[]) => getTransaction(...args)
}));

/** The account's count, as whoever acts on it asks */
const ask = (account: `0x${string}` = ACCOUNT) => valueOfWaiting(() => account).freshValue();
const receiptOf = (hash: `0x${string}`, from: `0x${string}` = ACCOUNT) => ({
	from,
	transactionHash: hash
});

/** Answer each reading with its count, recording what each was asked as of: a tag, or a block's hash */
function counts(answers: { pending: number; mined: number }) {
	const asked: (string | undefined)[] = [];
	getTransactionCount.mockImplementation(
		async (_client, { blockTag, blockHash }: { blockTag?: string; blockHash?: string }) => {
			asked.push(blockTag ?? blockHash);
			return blockTag === 'pending' ? answers.pending : answers.mined;
		}
	);
	return asked;
}

/** Count once, with the node answering these */
function countWith(answers: { pending: number; mined: number }) {
	counts(answers);
	return ask();
}

beforeEach(async () => {
	getTransactionCount.mockReset();
	getTransaction.mockReset();
	await tellSending();
});

describe('the count of waiting transactions', () => {
	it('counts the transactions the mempool holds beyond what is mined', async () => {
		expect(await countWith({ pending: 7, mined: 5 })).toBe(2);
		for (const call of getTransactionCount.mock.calls) {
			expect(call[1]).toMatchObject({ address: ACCOUNT });
		}
	});

	it('is 0 when everything sent is mined', async () => {
		expect(await countWith({ pending: 5, mined: 5 })).toBe(0);
	});

	// The count is a read: it goes by who is connected, and by nothing of a
	// flow. Until 2026-12-24 the signer was one of the flow settings. Before
	// the test below, which leaves the banner's value refusing for good
	it('is shown for the connected account with nothing told of flows', async () => {
		await tellSending({
			signer: { account: () => ACCOUNT, chainId: () => 1, onChange: () => () => {} }
		});
		configure({ flows: null });
		counts({ pending: 7, mined: 5 });

		const stop = show(() => waitingTransactions.count);
		await vi.waitFor(() => expect(waitingTransactions.count).toBe(2));
		stop();
	});

	// The settings are nothing an effect follows: shown before them, the count
	// said 0 for as long as it was shown, whatever waited
	it('refuses to be shown before the layer is told whose it is', () => {
		configure({ signer: null });

		expect(() => show(() => waitingTransactions.count)).toThrow('configure({ signer })');
	});

	// A node whose mempool lags its chain
	it('is never below 0', async () => {
		expect(await countWith({ pending: 4, mined: 5 })).toBe(0);
	});

	// Read the other way round, a transaction mined between the two reads
	// would be counted as still waiting
	it('reads the pending count before the mined one, which it reads at the block the reads are made at', async () => {
		const asked = counts({ pending: 5, mined: 5 });

		await ask();

		expect(asked).toEqual(['pending', HEAD]);
	});

	it('throws when a count cannot be read', async () => {
		getTransactionCount.mockRejectedValue(new Error('RPC down'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(ask()).rejects.toThrow('RPC down');
		logged.mockRestore();
	});

	// A node a block behind still holds a just-mined transaction as pending
	it('does not count again a transaction a node behind still holds, once one was seen mined', async () => {
		expect(await countWith({ pending: 6, mined: 6 })).toBe(0);

		expect(await countWith({ pending: 6, mined: 5 })).toBe(0);
	});

	// A stuck transaction is often missing from some nodes' mempools: one that
	// never heard of it says nothing is waiting, and the hold ended on that
	it('keeps counting a transaction seen waiting until the chain has mined it', async () => {
		expect(await countWith({ pending: 7, mined: 6 })).toBe(1);

		expect(await countWith({ pending: 6, mined: 6 })).toBe(1);
		expect(await countWith({ pending: 8, mined: 6 })).toBe(2);
		expect(await countWith({ pending: 8, mined: 7 })).toBe(1);
		expect(await countWith({ pending: 8, mined: 8 })).toBe(0);
	});

	it('keeps what it has seen for each account apart', async () => {
		expect(await countWith({ pending: 7, mined: 6 })).toBe(1);
		counts({ pending: 3, mined: 3 });

		expect(await ask('0x6666666666666666666666666666666666666666')).toBe(0);
	});

	// A nonce is of one chain: the same account has others on another
	it('keeps what it has seen on each chain apart, and asks the chain the app reads', async () => {
		expect(await countWith({ pending: 7, mined: 6 })).toBe(1);
		const { chain } = config;
		configure({ chain: { id: () => 10 } });
		try {
			getTransactionCount.mockClear();
			getTransaction.mockResolvedValue({ nonce: 2 });
			noteMinedTransaction(10, receiptOf(HASH));
			expect(await countWith({ pending: 3, mined: 3 })).toBe(0);
			const asked = [...getTransactionCount.mock.calls, ...getTransaction.mock.calls];
			expect(asked.map(([client]) => client.chain.id)).toEqual([10, 10, 10]);
		} finally {
			configure({ chain });
		}

		expect(await countWith({ pending: 7, mined: 6 })).toBe(1);
	});

	// The block it was made at is that chain's, and says nothing of the other
	it('has what follows a landing read from its block on the chain it counted, though the app reads another by then', async () => {
		expect(await countWith({ pending: 6, mined: 5 })).toBe(1);
		const { chain } = config;
		counts({ pending: 6, mined: 6 });

		const counting = ask();
		configure({ chain: { id: () => 10 } });
		try {
			await counting.catch(() => {});
			await settled();

			expect(minedFloor(1)?.number).toBe(1n);
			expect(minedFloor(10)).toBeNull();
		} finally {
			configure({ chain });
		}
	});

	// Sent from elsewhere, or by a wallet whose answer never came, and mined
	// between two counts: no count showed it waiting, so none saw it land, and
	// what it changed stayed on screen
	describe('when it finds one mined that no count had shown sent', () => {
		/** What names a tag, which only a transaction nobody can name has read again */
		function tagged() {
			const read = vi.fn();
			const stop = onInvalidate('loans', read);
			return { read, stop };
		}

		it('has everything read again, once', async () => {
			await countWith({ pending: 5, mined: 5 });
			const { read, stop } = tagged();

			await countWith({ pending: 6, mined: 6 });
			await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

			// The same standing shows nothing new
			await countWith({ pending: 6, mined: 6 });
			await settled();
			expect(read).toHaveBeenCalledTimes(1);
			stop();
		});

		it('reads nothing again at the first count, with nothing shown before it', async () => {
			const { read, stop } = tagged();

			await countWith({ pending: 6, mined: 6 });
			await settled();

			expect(read).not.toHaveBeenCalled();
			stop();
		});

		it('reads nothing again for one still waiting: its landing will', async () => {
			await countWith({ pending: 5, mined: 5 });
			const { read, stop } = tagged();

			await countWith({ pending: 6, mined: 5 });
			await settled();

			expect(read).not.toHaveBeenCalled();
			stop();
		});

		// Its reads followed it as it was mined
		it('reads nothing again for one of the app’s own', async () => {
			await countWith({ pending: 5, mined: 5 });
			const { read, stop } = tagged();
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(1, receiptOf(HASH));

			await countWith({ pending: 6, mined: 6 });
			await settled();

			expect(read).not.toHaveBeenCalled();
			stop();
		});

		it('has everything read again when another was mined beside the app’s own', async () => {
			await countWith({ pending: 5, mined: 5 });
			const { read, stop } = tagged();
			getTransaction.mockResolvedValue({ nonce: 6 });
			noteMinedTransaction(1, receiptOf(HASH));

			await countWith({ pending: 7, mined: 7 });

			await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
			stop();
		});

		// One of the app's own had been seen waiting, so the counts had shown it
		// sent: it accounts for none of those mined past that
		it('has everything read again when another was mined past the app’s own that was seen waiting', async () => {
			await countWith({ pending: 6, mined: 5 });
			const { read, stop } = tagged();
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(1, receiptOf(HASH));

			// The app's own is mined, one more with it, and a third waits
			await countWith({ pending: 8, mined: 7 });

			await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
			stop();
		});
	});

	describe('after a transaction of its own was mined', () => {
		// The flow after one that just landed was held behind that one, by a node
		// that hadn't seen its block yet
		it('does not count it, whatever a node behind says', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(1, receiptOf(HASH));

			expect(await countWith({ pending: 6, mined: 5 })).toBe(0);
			expect(getTransaction).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ hash: HASH })
			);
		});

		// A receipt names its sender checksummed, and a wallet may give the
		// account in lower case
		it('takes the account in either letter case as the same one', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(1, receiptOf(HASH, '0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD'));
			counts({ pending: 6, mined: 5 });

			expect(await ask('0xabcdefabcdefabcdefabcdefabcdefabcdefabcd')).toBe(0);
		});

		it('reads its nonce once', async () => {
			getTransaction.mockResolvedValue({ nonce: 5 });
			noteMinedTransaction(1, receiptOf(HASH));

			await countWith({ pending: 6, mined: 6 });
			await countWith({ pending: 6, mined: 6 });

			expect(getTransaction).toHaveBeenCalledTimes(1);
		});

		it('counts without its nonce when that can’t be read, and reads it at the next count', async () => {
			getTransaction.mockRejectedValueOnce(new Error('not found'));
			noteMinedTransaction(1, receiptOf(HASH));

			expect(await countWith({ pending: 6, mined: 5 })).toBe(1);
			getTransaction.mockResolvedValue({ nonce: 5 });
			expect(await countWith({ pending: 6, mined: 5 })).toBe(0);
		});
	});
});
