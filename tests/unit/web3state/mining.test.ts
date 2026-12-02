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
const wagmi = { id: 'config' } as unknown as Config;

let waitForTransactionReceipt: ReturnType<typeof vi.fn>;
let getBlockNumber: ReturnType<typeof vi.fn>;

async function load() {
	return import('#lib/web3state/mining.js');
}

beforeEach(() => {
	vi.resetModules();
	waitForTransactionReceipt = vi.fn();
	getBlockNumber = vi.fn().mockResolvedValue(0n);
	vi.doMock('@wagmi/core', () => ({ waitForTransactionReceipt, getBlockNumber }));
});

afterEach(() => {
	vi.useRealTimers();
});

describe('awaitMined', () => {
	it('waits for one confirmation of the hash on the config it is given', async () => {
		waitForTransactionReceipt.mockResolvedValue({ status: 'success' });
		const { awaitMined } = await load();

		const mined = await awaitMined(wagmi, HASH);

		expect(waitForTransactionReceipt).toHaveBeenCalledWith(
			wagmi,
			expect.objectContaining({ hash: HASH, confirmations: 1 })
		);
		expect(mined).toEqual({ receipt: { status: 'success' }, replacement: null });
	});

	it('returns what replaced the transaction, with the receipt viem hands back', async () => {
		waitForTransactionReceipt.mockImplementation(async (_config, { onReplaced }) => {
			onReplaced({ reason: 'cancelled', transaction: { hash: REPLACEMENT } });
			return { status: 'success' };
		});
		const { awaitMined } = await load();

		expect(await awaitMined(wagmi, HASH)).toEqual({
			receipt: { status: 'success' },
			replacement: { reason: 'cancelled', hash: REPLACEMENT }
		});
	});

	it('lets a failed wait reject, and marks it as a wait that failed', async () => {
		const timeout = new Error('timeout waiting for receipt');
		waitForTransactionReceipt.mockRejectedValue(timeout);
		const { awaitMined, isReceiptWaitFailure } = await load();

		await expect(awaitMined(wagmi, HASH)).rejects.toBe(timeout);
		expect(isReceiptWaitFailure(timeout)).toBe(true);
		expect(isReceiptWaitFailure(new Error('timeout waiting for receipt'))).toBe(false);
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

	it.each([
		['cancelled', 'Transaction was cancelled from your wallet.'],
		['replaced', 'Transaction was replaced by a different one from your wallet.'],
		['anything else', 'Transaction was replaced by a different one from your wallet.']
	])('abandons a %s transaction, which did not do the work', async (reason, message) => {
		const { judgeReplacement } = await load();

		expect(judgeReplacement({ reason, hash: REPLACEMENT })).toEqual({ kind: 'abandon', message });
	});
});

// The decisions for a multisig's requests, with a real one's events, are in
// tests/unit/transactions/safeDeferral.test.ts: these are the layer's own,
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
		['rebuild', { hash: HASH, id: ID }, reverted, judging(null)]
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

		await readsReachMinedBlock(wagmi);

		expect(getBlockNumber).not.toHaveBeenCalled();
	});

	it('waits until the reads have reached the highest block noted, asking once a second', async () => {
		vi.useFakeTimers();
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		noteMinedBlock({
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		// A lower one noted later moves nothing back
		noteMinedBlock({
			blockNumber: 90n,
			blockHash: '0x000000000000000000000000000000000000000000000000000000000000005a'
		});
		getBlockNumber.mockResolvedValueOnce(98n).mockResolvedValueOnce(99n).mockResolvedValue(100n);
		const reached = vi.fn();

		const waiting = readsReachMinedBlock(wagmi).then(reached);
		await vi.advanceTimersByTimeAsync(1_999);
		expect(reached).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await waiting;

		expect(getBlockNumber).toHaveBeenCalledTimes(3);
		expect(getBlockNumber).toHaveBeenCalledWith(wagmi, { cacheTime: 0 });
	});

	// A read RPC a block behind gets a block's time to catch up. Sent and
	// simulated there, the transaction would revert for want of what the last
	// one did
	it('fails when the reads are still behind after a block', async () => {
		vi.useFakeTimers();
		const { noteMinedBlock, readsReachMinedBlock } = await load();
		const { config } = await import('#lib/web3state/config.js');
		noteMinedBlock({
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		getBlockNumber.mockResolvedValue(99n);
		const failed = vi.fn();

		const waiting = readsReachMinedBlock(wagmi).catch(failed);
		await vi.advanceTimersByTimeAsync(config.blockTimeMs - 1_000);
		expect(failed).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1_000);
		await waiting;

		expect(failed.mock.calls[0]![0].message).toMatch(/hasn't caught up .* Retry in a moment/);
	});
});
