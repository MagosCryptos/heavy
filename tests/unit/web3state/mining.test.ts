import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import type { Deferral } from '#lib/web3state/mining.js';

/**
 * What becomes of a transaction once it is sent. viem resolves with the
 * replacement's receipt when a transaction is cancelled or replaced, so what
 * was replaced has to be read from onReplaced, and a cancelled one must not
 * count as done; one sent in an earlier run is never sent again while it can
 * still land; and nothing is sent before the reads have reached the block the
 * last one was mined in.
 */

const HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const REPLACEMENT = ('0x' + '2'.repeat(64)) as `0x${string}`;
const ID = ('0x' + 'a'.repeat(64)) as `0x${string}`;
// The same, as a node may write it
const SHOUTED = `0x${'A'.repeat(64)}` as const;
// The chain's client, which the wait for a receipt is made through
const CLIENT = { id: 'client' };
const wagmi = { id: 'config', chains: [], getClient: () => CLIENT } as unknown as Config;

let waitForTransactionReceipt: ReturnType<typeof vi.fn>;
let getBlockNumber: ReturnType<typeof vi.fn>;

// The layer loaded anew, and told the config it reaches the chain through
async function load() {
	(await import('#lib/web3state/config.js')).configure({ wagmi });
	return import('#lib/web3state/mining.js');
}

beforeEach(() => {
	vi.resetModules();
	waitForTransactionReceipt = vi.fn();
	getBlockNumber = vi.fn().mockResolvedValue(0n);
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		waitForTransactionReceipt,
		getBlockNumber
	}));
});

afterEach(() => {
	vi.useRealTimers();
});

describe('awaitMined', () => {
	it('waits for one confirmation of the hash, through the client of the config the layer was told, with no limit', async () => {
		waitForTransactionReceipt.mockResolvedValue({ status: 'success' });
		const { awaitMined } = await load();

		const mined = await awaitMined(1, HASH);

		expect(waitForTransactionReceipt).toHaveBeenCalledWith(
			CLIENT,
			expect.objectContaining({ hash: HASH, confirmations: 1, timeout: 0 })
		);
		// With no record of the transaction, viem is told of no nonce to look in
		expect(waitForTransactionReceipt.mock.calls[0]![1]).not.toHaveProperty('replacement');
		expect(mined).toEqual({ receipt: { status: 'success' }, replacement: null });
	});

	// viem looks for what took the transaction's place where the record says
	it('tells the wait the sender and nonce of the record it is handed, and what the transaction was', async () => {
		waitForTransactionReceipt.mockResolvedValue({ status: 'success' });
		const { awaitMined } = await load();
		const from = '0x1111111111111111111111111111111111111111' as const;
		const to = '0x2222222222222222222222222222222222222222' as const;

		await awaitMined(1, HASH, {
			hash: HASH,
			from,
			nonce: 7,
			to,
			input: '0xabcd',
			value: 3n
		});

		expect(waitForTransactionReceipt.mock.calls[0]![1].replacement).toEqual({
			from,
			nonce: 7,
			to,
			input: '0xabcd',
			value: 3n
		});
	});

	it('returns what replaced the transaction, with the receipt viem hands back', async () => {
		waitForTransactionReceipt.mockImplementation(async (_config, { onReplaced }) => {
			onReplaced({ reason: 'cancelled', transaction: { hash: REPLACEMENT } });
			return { status: 'success' };
		});
		const { awaitMined } = await load();

		expect(await awaitMined(1, HASH)).toEqual({
			receipt: { status: 'success' },
			replacement: { reason: 'cancelled', hash: REPLACEMENT }
		});
	});

	// What failed is a request to the node read from, which says nothing of the
	// transaction: whoever sent it is told that one, not the node's sentence
	it('rejects a wait that failed as a transaction not confirmed, with what failed it', async () => {
		const refused = new Error('HTTP request failed.');
		waitForTransactionReceipt.mockRejectedValue(refused);
		const { awaitMined } = await load();

		const thrown = await awaitMined(1, HASH).catch((error: unknown) => error);

		expect(thrown).toMatchObject({ name: 'Web3TransactionError', reason: 'unconfirmed' });
		expect((thrown as Error).cause).toBe(refused);
	});
});

describe('judgeReplacement', () => {
	it('follows the same transaction sent again with higher gas', async () => {
		const { judgeReplacement } = await load();

		expect(judgeReplacement({ reason: 'repriced', hash: REPLACEMENT })).toEqual({
			kind: 'follow',
			hash: REPLACEMENT
		});
	});

	// The reason is viem's own word for it (`ReplacementReason`), handed on as it is
	it.each(['cancelled', 'replaced'] as const)(
		'abandons a %s transaction, which did not do the work',
		async (reason) => {
			const { judgeReplacement } = await load();

			expect(judgeReplacement({ reason, hash: REPLACEMENT })).toEqual({ kind: 'abandon', reason });
		}
	);
});

// What the node a transaction was sent through says of it: the one source of
// the sender and nonce a wait is pointed at
describe('findSent', () => {
	const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
	const CONTRACT = '0x2222222222222222222222222222222222222222' as const;
	const SENT = {
		hash: HASH,
		from: ACCOUNT,
		nonce: 7,
		to: CONTRACT,
		input: '0xabcd' as const,
		value: 3n
	};

	it('makes the record of what the node says of this very hash, and of nothing more', async () => {
		const { findSent } = await load();
		const lookUp = vi.fn().mockResolvedValue({ ...SENT, gas: 21_000n, blockNumber: null });

		expect(await findSent(HASH, lookUp)).toEqual(SENT);
		expect(lookUp.mock.calls).toEqual([[HASH]]);
	});

	it('takes a hash written in other case for the same transaction', async () => {
		const { findSent } = await load();

		const record = await findSent(ID, async () => ({ ...SENT, hash: SHOUTED }));

		expect(record).toEqual({ ...SENT, hash: ID });
	});

	it('believes at once a node that says there is nowhere to ask', async () => {
		vi.useFakeTimers();
		const { findSent } = await load();
		const lookUp = vi.fn().mockResolvedValue(null);

		// No time passes: it is not asked again
		expect(await findSent(HASH, lookUp)).toBeNull();
		expect(lookUp).toHaveBeenCalledTimes(1);
	});

	it.each([
		['fails', () => Promise.reject(new Error('The wallet does not say'))],
		[
			'throws as it is asked',
			() => {
				throw new Error('No wallet');
			}
		],
		['answers with another transaction', async () => ({ ...SENT, hash: REPLACEMENT })],
		['answers with a nonce that is no whole number', async () => ({ ...SENT, nonce: 7.5 })]
	])(
		'asks a node that %s four times, half a second apart, and then has no record',
		async (_what, answer) => {
			vi.useFakeTimers();
			const { findSent } = await load();
			const lookUp = vi.fn(answer as () => Promise<never>);
			let record: unknown = 'not yet';

			void findSent(HASH, lookUp).then((found) => (record = found));
			await vi.advanceTimersByTimeAsync(0);
			expect(lookUp).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(499);
			expect(lookUp).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(lookUp).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(1_000);
			expect(lookUp).toHaveBeenCalledTimes(4);
			expect(record).toBeNull();

			// And never a fifth time
			await vi.advanceTimersByTimeAsync(60_000);
			expect(lookUp).toHaveBeenCalledTimes(4);
		}
	);

	it('takes the record from a later answer', async () => {
		vi.useFakeTimers();
		const { findSent } = await load();
		const lookUp = vi.fn().mockRejectedValueOnce(new Error('Not yet')).mockResolvedValue(SENT);

		const finding = findSent(HASH, lookUp);
		await vi.advanceTimersByTimeAsync(500);

		expect(await finding).toEqual(SENT);
		expect(lookUp).toHaveBeenCalledTimes(2);
	});
});

// The decisions for a multisig's requests, with a real one's events, are in
// tests/unit/internals/recipes/safeDeferral.test.ts: these are the layer's own,
// for a deferral that says only whether a request was carried out
describe('reconcileSent', () => {
	const mined = { status: 'success' as const, logs: [] };
	const reverted = { status: 'reverted' as const, logs: [] };
	const judging = (verdict: ReturnType<Deferral['judge']>): Deferral => ({
		resolve: async () => HASH,
		judge: () => verdict
	});

	it.each([
		['send', { hash: null, id: null }, null, undefined],
		['rewait', { hash: HASH, id: null }, null, undefined],
		['rebuild', { hash: HASH, id: null }, reverted, undefined],
		['complete', { hash: HASH, id: null }, mined, undefined],
		['resolve', { hash: null, id: ID }, null, judging(null)],
		['resolve', { hash: null, id: ID }, mined, judging(null)],
		['complete', { hash: HASH, id: ID }, mined, judging(null)],
		['rebuild', { hash: HASH, id: ID }, mined, judging({ message: 'it failed', spent: true })],
		['resolveAgain', { hash: HASH, id: ID }, mined, judging({ message: 'another', spent: false })],
		['rewait', { hash: HASH, id: ID }, null, judging({ message: 'another', spent: false })],
		// It carried nothing out, so the request stands
		['resolveAgain', { hash: HASH, id: ID }, reverted, judging(null)],
		// with nobody to resolve it, it can only be sent
		['rebuild', { hash: HASH, id: ID }, reverted, undefined],
		// unless it is the request itself, which a wallet that carries one out at
		// once can answer with
		['rebuild', { hash: ID, id: ID }, reverted, judging(null)],
		['rebuild', { hash: SHOUTED, id: ID }, reverted, judging(null)]
	] as const)('%s for %o', async (decision, sent, receipt, deferral) => {
		const { reconcileSent } = await load();

		expect(reconcileSent(sent, receipt, deferral)).toBe(decision);
	});

	it('does not judge a transaction that has no request behind it', async () => {
		const { reconcileSent } = await load();
		const judge = vi.fn();

		expect(
			reconcileSent({ hash: HASH, id: null }, mined, { resolve: async () => HASH, judge })
		).toBe('complete');
		expect(judge).not.toHaveBeenCalled();
	});
});

describe('readsReachMinedBlock', () => {
	it('does not ask for the head before a transaction has been mined', async () => {
		const { readsReachMinedBlock } = await load();

		await readsReachMinedBlock();

		expect(getBlockNumber).not.toHaveBeenCalled();
	});

	it('waits until the reads have reached the highest block noted, asking once a second', async () => {
		vi.useFakeTimers();
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		noteMinedBlock(1, {
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		// A lower one noted later moves nothing back
		noteMinedBlock(1, {
			blockNumber: 90n,
			blockHash: '0x000000000000000000000000000000000000000000000000000000000000005a'
		});
		getBlockNumber.mockResolvedValueOnce(98n).mockResolvedValueOnce(99n).mockResolvedValue(100n);
		const reached = vi.fn();

		const waiting = readsReachMinedBlock().then(reached);
		await vi.advanceTimersByTimeAsync(1_999);
		expect(reached).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await waiting;

		expect(getBlockNumber).toHaveBeenCalledTimes(3);
		expect(getBlockNumber).toHaveBeenCalledWith(CLIENT, { cacheTime: 0 });
	});

	// The block is a chain's: one mined on another chain holds nothing here
	it('waits for nothing on a chain where no transaction was mined, whatever was mined on another', async () => {
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		const { config, configure } = await import('#lib/web3state/config.js');
		const before = config.chain;
		let reading = 1;
		configure({ chain: { id: () => reading } });
		noteMinedBlock(1, {
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		getBlockNumber.mockResolvedValue(5n);

		reading = 2;
		await readsReachMinedBlock();

		expect(getBlockNumber).not.toHaveBeenCalled();
		configure({ chain: before });
	});

	// The head is the chain's own: asked of another chain's node, the reads
	// would be let by, or held, by a block that is none of theirs
	it('asks the node of the chain the transaction was mined on', async () => {
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		const { config, configure } = await import('#lib/web3state/config.js');
		const before = config.chain;
		const clientOn = (chainId: number) => ({ ...CLIENT, chainId });
		configure({
			chain: { id: () => 10 },
			wagmi: {
				...wagmi,
				getClient: ({ chainId }: { chainId: number }) => clientOn(chainId)
			} as never
		});
		noteMinedBlock(10, {
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		getBlockNumber.mockResolvedValue(100n);

		await readsReachMinedBlock();

		expect(getBlockNumber.mock.calls.map(([client]) => client)).toEqual([clientOn(10)]);
		configure({ chain: before });
	});

	// A read RPC a block behind gets a block's time to catch up. Sent and
	// simulated there, the transaction would revert for want of what the last
	// one did
	// A block's time of the chain the transaction was mined on, as its chain
	// in the config says it
	it('gives the reads a block of their own chain to catch up', async () => {
		vi.useFakeTimers();
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		const { configure } = await import('#lib/web3state/config.js');
		configure({ wagmi: { ...wagmi, chains: [{ id: 1, blockTime: 3_000 }] } as never });
		noteMinedBlock(1, {
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		getBlockNumber.mockResolvedValue(99n);
		const failed = vi.fn();

		const waiting = readsReachMinedBlock().catch(failed);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(failed).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1_000);
		await waiting;

		expect(failed.mock.calls[0]![0]).toMatchObject({ reason: 'readsBehind' });
	});

	it('fails when the reads are still behind after a block', async () => {
		vi.useFakeTimers();
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		const { blockTimeOf } = await import('#lib/web3state/config.js');
		noteMinedBlock(1, {
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		getBlockNumber.mockResolvedValue(99n);
		const failed = vi.fn();

		const waiting = readsReachMinedBlock().catch(failed);
		await vi.advanceTimersByTimeAsync(blockTimeOf(1) - 1_000);
		expect(failed).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1_000);
		await waiting;

		expect(failed.mock.calls[0]![0]).toMatchObject({ reason: 'readsBehind' });
	});
});
