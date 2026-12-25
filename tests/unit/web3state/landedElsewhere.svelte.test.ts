import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import {
	chainHeadSeen,
	sharedRequest,
	waitingTransactions,
	Web3Value
} from '#lib/web3state/index.js';
import { show } from '#lib/web3state/testing.svelte.js';
import { blockAt, headAt } from '../../mocks/blocks.js';
import { tellSending } from '../../mocks/sending.js';
import { settled } from '../../mocks/settled.js';

/**
 * A transaction the app did not see mined (sent from another app, or from
 * this one before a reload) is found mined by the count of the account's.
 * What is read from an indexer has to be asked again then, and from the block
 * the count was made at: the indexer follows the chain a moment behind it,
 * and a value with no period that is answered from the block before keeps
 * that answer.
 */

const ACCOUNT = '0x00000000000000000000000000000000000a11ce' as const;

// The chain, and how many of the account's transactions it has mined by each
// block; the count sent takes in the one that waits
const chain = vi.hoisted(() => ({
	head: 100n,
	sent: 6,
	mined: (block: bigint) => (block >= 101n ? 6 : 5)
}));
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlock: async () => blockAt(chain.head),
	getTransactionCount: async (
		_config: unknown,
		{ blockTag, blockNumber = chain.head }: { blockTag?: string; blockNumber?: bigint }
	) => (blockTag === 'pending' ? chain.sent : chain.mined(blockNumber))
}));

describe('what is read from an indexer once a transaction sent from elsewhere has landed', () => {
	// The last block the indexer has taken in, and what it lists there
	let indexed: bigint;
	const behind = (thrown: unknown) => thrown instanceof Error && thrown.message === 'behind';
	const listLoans = (account: string) =>
		sharedRequest(
			['loans of', account],
			async ({ floor }) => {
				if (floor && indexed < floor.number) throw new Error('behind');
				return indexed >= 101n ? ['the loan opened in block 101'] : [];
			},
			behind
		);

	beforeAll(() =>
		tellSending({ signer: { account: () => ACCOUNT, chainId: () => 1, onChange: () => () => {} } })
	);
	beforeEach(() => {
		vi.useFakeTimers();
		chain.head = 100n;
		indexed = 100n;
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('is read of the block it landed in, or a later one, though the indexer comes to it after the count', async () => {
		// As the app's listing of loans: no period, read again after a
		// transaction that changes the loans, or one nobody can say what it changed
		const listing = new Web3Value({
			label: 'list the loans',
			read: listLoans,
			of: () => [ACCOUNT],
			every: Infinity,
			invalidatedBy: ['loans']
		});
		const stop = show(() => [waitingTransactions.count, listing.current]);
		chainHeadSeen(headAt(100n));
		await settled();
		expect(waitingTransactions.count).toBe(1);
		expect(listing.current).toEqual([]);

		chain.head = 101n;
		chainHeadSeen(headAt(101n));
		await settled();
		expect(waitingTransactions.count).toBe(0);
		// Not listed yet, and still to be asked: the indexer has not come to the block
		expect(listing.reading).toBe(true);

		indexed = 101n;
		await vi.advanceTimersByTimeAsync(1_000);

		expect(listing.current).toEqual(['the loan opened in block 101']);
		stop();
	});
});
