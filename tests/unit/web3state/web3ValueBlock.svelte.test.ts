import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { erc20Abi } from 'viem';

// A block's hash is its number again
const { sent, blockAt } = vi.hoisted(() => {
	const blockAt = (number: bigint) => ({
		number,
		hash: `0x${number.toString(16).padStart(64, '0')}` as `0x${string}`
	});
	return {
		blockAt,
		sent: {
			getBlock: vi.fn(async () => blockAt(100n)),
			readContract: vi.fn(async (..._call: unknown[]) => 5n)
		}
	};
});

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	...sent
}));

import {
	chainMoved,
	invalidate,
	readContract,
	sharedRequest,
	Web3Value
} from '#lib/web3state/index.js';
import { noteMinedBlock } from '#lib/web3state/mining.js';
import { emptyCache, holdRead, show } from '#lib/web3state/testing.svelte.js';
import { settled } from '../../mocks/settled.js';
import { testClientOf } from '../../mocks/testClient.js';

const TOKEN = '0x00000000000000000000000000000000000000aa' as const;
const ALICE = '0x00000000000000000000000000000000000000a1' as const;
const BOB = '0x00000000000000000000000000000000000000b0' as const;
const balanceOf = (account: `0x${string}`) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;

// Read by nothing but the test: with no period, and after no transaction
const alone = { every: Infinity, invalidatedBy: [] } as const;

// Readers as an app writes them: async functions that ask through the layer
const readBalance = (account: `0x${string}`) => readContract(balanceOf(account));
const readStats = () => sharedRequest(['https://api.example/stats'], async () => 'stats');

describe('the block a Web3Value was read at', () => {
	let leave: (() => void) | undefined;

	beforeEach(() => {
		sent.getBlock.mockResolvedValue(blockAt(100n));
	});

	afterEach(async () => {
		leave?.();
		leave = undefined;
		await settled();
		emptyCache();
		vi.clearAllMocks();
	});

	it('is the block its read asked the chain at, and none before a value is held', async () => {
		const value = new Web3Value({ label: 'read a balance', read: readBalance, of: () => [ALICE] });
		leave = show(() => [value.current, value.blockNumber, value.blockHash]);
		expect(value.blockNumber).toBeNull();
		expect(value.blockHash).toBeNull();

		await settled();

		expect(value.current).toBe(5n);
		expect(value.blockNumber).toBe(100n);
		// Which block of that number: the one its call named
		expect(value.blockHash).toBe(blockAt(100n).hash);
		expect(sent.readContract.mock.calls[0]).toMatchObject([
			testClientOf(1),
			{ blockHash: blockAt(100n).hash }
		]);
	});

	it('follows the chain: read again at a later head, it says that one', async () => {
		const value = new Web3Value({
			label: 'read a balance',
			read: readBalance,
			of: () => [ALICE],
			...alone
		});
		await value.freshValue();
		sent.getBlock.mockResolvedValue(blockAt(101n));

		await value.freshValue();

		expect(value.blockNumber).toBe(101n);
	});

	it('is none for a value whose read asked the chain nothing: a request to an API', async () => {
		// The chain is being read meanwhile, at a block this value has no part in
		const balance = new Web3Value({
			label: 'read a balance',
			read: readBalance,
			of: () => [ALICE]
		});
		const stats = new Web3Value({ label: 'read stats', read: readStats, of: () => [], ...alone });

		await Promise.all([balance.freshValue(), stats.freshValue()]);

		expect(stats.current).toBe('stats');
		expect(stats.blockNumber).toBeNull();
		expect(stats.blockHash).toBeNull();
		expect(balance.blockNumber).toBe(100n);
	});

	it('is none for a value whose read named its own block', async () => {
		const readPending = (account: `0x${string}`) =>
			readContract({ ...balanceOf(account), blockTag: 'pending' });
		const value = new Web3Value({ label: 'read pending', read: readPending, of: () => [ALICE] });

		await value.freshValue();

		expect(value.blockNumber).toBeNull();
	});

	it('is the block of the value its read began by asking for', async () => {
		const balance = new Web3Value({
			label: 'read a balance',
			read: readBalance,
			of: () => [ALICE]
		});
		const doubled = new Web3Value({
			label: 'double a balance',
			read: async () => 2n * (await balance.loadedValue()),
			of: () => [],
			...alone
		});

		expect(await doubled.freshValue()).toBe(10n);

		expect(doubled.blockNumber).toBe(100n);
	});

	// It would ask the chain anew under the values read with this one, and
	// replace a read of the other in progress (the loans' check once sent the
	// listing's query twice on every connect)
	it("refuses a value asked for as it is now inside another value's read", async () => {
		const balance = new Web3Value({
			label: 'read a balance',
			read: readBalance,
			of: () => [ALICE]
		});
		const doubled = new Web3Value({
			label: 'double a balance',
			read: async () => 2n * (await balance.freshValue()),
			of: () => [],
			...alone
		});

		await expect(doubled.freshValue()).rejects.toThrow(/inside another value's read/);
	});

	it('is the block of its own calls, made after it began by asking a value that asks the chain nothing', async () => {
		const stats = new Web3Value({ label: 'read stats', read: readStats, of: () => [], ...alone });
		const both = new Web3Value({
			label: 'read stats and a balance',
			read: async () => {
				const [named, balance] = [stats.loadedValue(), readBalance(ALICE)];
				return `${await named}: ${await balance}`;
			},
			of: () => [],
			...alone
		});

		expect(await both.freshValue()).toBe('stats: 5');

		expect(both.blockNumber).toBe(100n);
		expect(stats.blockNumber).toBeNull();
	});

	// What it asked later was asked at that block or a later one
	it('is the block of the first call its read began with, when a later one was made at a later block', async () => {
		sent.getBlock.mockResolvedValueOnce(blockAt(100n)).mockResolvedValue(blockAt(101n));
		const both = new Web3Value({
			label: 'read at two blocks',
			read: async () => {
				const first = readContract(balanceOf(TOKEN));
				// A turn later, as whoever reads in order to act asks: the chain
				// has another block by now
				await Promise.resolve();
				chainMoved();
				const second = readBalance(ALICE);
				return (await first) + (await second);
			},
			of: () => [],
			...alone
		});

		await both.freshValue();

		expect(
			sent.readContract.mock.calls.map(([, call]) =>
				BigInt((call as { blockHash: string }).blockHash)
			)
		).toEqual([100n, 101n]);
		expect(both.blockNumber).toBe(100n);
	});

	// A Retry refreshes the values of its alert in one go: each asked the
	// chain anew, so three values were read at three blocks, with three heads
	// asked for
	it('is one block for the values asked anew in one turn, for which the head is asked once', async () => {
		const values = [ALICE, BOB, TOKEN].map(
			(account) =>
				new Web3Value({ label: 'read a balance', read: readBalance, of: () => [account], ...alone })
		);
		leave = show(() => values.map((value) => value.current));
		await settled();
		const asked = sent.getBlock.mock.calls.length;
		// Each head asked for from now on is a block later than the one before
		let head = 100n;
		sent.getBlock.mockImplementation(async () => blockAt(++head));

		for (const value of values) value.refresh();
		await settled();

		expect(sent.getBlock.mock.calls.length - asked).toBe(1);
		expect(values.map((value) => value.blockNumber)).toEqual([101n, 101n, 101n]);
	});

	// As a transaction of the app's has them follow it: its block noted, and
	// the reads asked anew, in one turn. Read at a head asked for, they cost
	// a request each transaction, and could be no later
	it('is the block a transaction of the app was mined in, for the reads that follow it, with no head asked for', async () => {
		const value = new Web3Value({ label: 'read a balance', read: readBalance, of: () => [ALICE] });
		leave = show(() => value.current);
		await settled();
		const asked = sent.getBlock.mock.calls.length;

		const mined = blockAt(105n);
		noteMinedBlock(1, { blockNumber: mined.number, blockHash: mined.hash });
		void invalidate([]);
		await settled();

		expect(sent.getBlock.mock.calls.length).toBe(asked);
		expect(value.blockNumber).toBe(105n);
	});

	it('is none for a value whose read began by asking another chain than the app reads', async () => {
		const readElsewhere = (account: `0x${string}`) =>
			readContract({ ...balanceOf(account), chainId: 11155111 } as never);
		const value = new Web3Value({
			label: 'read elsewhere',
			read: readElsewhere,
			of: () => [ALICE]
		});

		await value.freshValue();

		expect(value.blockNumber).toBeNull();
	});

	it('is none again once the value is emptied, and for one a failure hides (dropOnFailure)', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const value = new Web3Value({
			label: 'read a balance',
			read: readBalance,
			of: () => [ALICE],
			dropOnFailure: true,
			...alone
		});
		await value.freshValue();
		expect(value.blockNumber).toBe(100n);

		sent.readContract.mockRejectedValueOnce(new Error('rpc down'));
		await value.freshValue().catch(() => {});
		expect(value.blockNumber).toBeNull();

		await value.freshValue();
		expect(value.blockNumber).toBe(100n);
		emptyCache();
		expect(value.blockNumber).toBeNull();
		logged.mockRestore();
	});

	it('is none for a value a test holds: nothing was asked of any block', () => {
		const value = new Web3Value({ label: 'read a balance', read: readBalance, of: () => [ALICE] });
		holdRead(readBalance, [ALICE], 7n);

		expect(value.current).toBe(7n);
		expect(value.blockNumber).toBeNull();
	});
});
