import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { erc20Abi } from 'viem';

const sent = vi.hoisted(() => ({
	getBlockNumber: vi.fn(async () => 100n),
	readContract: vi.fn(async (..._call: unknown[]) => 5n)
}));

vi.mock('@wagmi/core', () => sent);

import { chainMoved, readContract, sharedRequest, Web3Value } from '#lib/web3state/index.js';
import { emptyCache, holdRead, show } from '#lib/web3state/testing.svelte.js';
import { settled } from '../../mocks/settled.js';

const config = {} as Config;
const TOKEN = '0x00000000000000000000000000000000000000aa' as const;
const ALICE = '0x00000000000000000000000000000000000000a1' as const;
const balanceOf = (account: `0x${string}`) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;

// Read by nothing but the test: with no period, and after no transaction
const alone = { every: Infinity, invalidatedBy: [] } as const;

// Readers as an app writes them: async functions that ask through the layer
const readBalance = (account: `0x${string}`) => readContract(config, balanceOf(account));
const readStats = () => sharedRequest(['https://api.example/stats'], async () => 'stats');

describe('the block a Web3Value was read at', () => {
	let leave: (() => void) | undefined;

	beforeEach(() => {
		sent.getBlockNumber.mockResolvedValue(100n);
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
		leave = show(() => [value.current, value.blockNumber]);
		expect(value.blockNumber).toBeNull();

		await settled();

		expect(value.current).toBe(5n);
		expect(value.blockNumber).toBe(100n);
		expect(sent.readContract.mock.calls[0]).toMatchObject([config, { blockNumber: 100n }]);
	});

	it('follows the chain: read again at a later head, it says that one', async () => {
		const value = new Web3Value({
			label: 'read a balance',
			read: readBalance,
			of: () => [ALICE],
			...alone
		});
		await value.freshValue();
		sent.getBlockNumber.mockResolvedValue(101n);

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
		expect(balance.blockNumber).toBe(100n);
	});

	it('is none for a value whose read named its own block', async () => {
		const readPending = (account: `0x${string}`) =>
			readContract(config, { ...balanceOf(account), blockTag: 'pending' });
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
			read: async () => 2n * (await balance.freshValue()),
			of: () => [],
			...alone
		});

		expect(await doubled.freshValue()).toBe(10n);

		expect(doubled.blockNumber).toBe(100n);
	});

	it('is the block of its own calls, made after it began by asking a value that asks the chain nothing', async () => {
		const stats = new Web3Value({ label: 'read stats', read: readStats, of: () => [], ...alone });
		const both = new Web3Value({
			label: 'read stats and a balance',
			read: async () => {
				const [named, balance] = [stats.freshValue(), readBalance(ALICE)];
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
		sent.getBlockNumber.mockResolvedValueOnce(100n).mockResolvedValue(101n);
		const both = new Web3Value({
			label: 'read at two blocks',
			read: async () => {
				const first = readContract(config, balanceOf(TOKEN));
				// As whoever reads in order to act asks: the chain has another block by now
				chainMoved();
				const second = readBalance(ALICE);
				return (await first) + (await second);
			},
			of: () => [],
			...alone
		});

		await both.freshValue();

		expect(
			sent.readContract.mock.calls.map(([, call]) => (call as { blockNumber: bigint }).blockNumber)
		).toEqual([100n, 101n]);
		expect(both.blockNumber).toBe(100n);
	});

	it('is none for a value whose read began by asking another chain than the app reads', async () => {
		const readElsewhere = (account: `0x${string}`) =>
			readContract(config, { ...balanceOf(account), chainId: 11155111 } as never);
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
