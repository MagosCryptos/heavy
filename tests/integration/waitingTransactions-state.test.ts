import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { flushSync } from 'svelte';
import { settled } from '../mocks/settled.js';
import { show } from '#lib/web3state/testing.svelte.js';
import { createReactiveState } from '../mocks/reactiveState.svelte.js';
import { BLOCK_TIME_MS, retryDelay } from '#lib/utils/timing.js';

/**
 * The connected account's transactions not yet mined, from any app: the
 * banner's count. The app can't tell what they change, so when they land
 * everything is read again.
 */

// Two accounts, new for each test: what an account was last counted with is
// kept for the session, as its landing is told by it
let A: `0x${string}`;
let B: `0x${string}`;
let accounts = 0;
const nextAccount = () => `0x${(++accounts).toString(16).padStart(40, '0')}` as const;

const readWaitingTransactionCount = vi.fn<(account: string) => Promise<number>>();
vi.mock('#lib/internals/web3/index.js', () => ({
	readSentTransaction: async () => null,
	readWaitingTransactionCount: (account: string) => readWaitingTransactionCount(account)
}));
const invalidate = vi.fn<(...tags: [] | [readonly string[]]) => Promise<void>>();
// The layer's own, for a test of what the landing sets off
const layer = vi.hoisted(() => ({
	invalidate: undefined as ((...tags: [] | [readonly string[]]) => Promise<void>) | undefined
}));
vi.mock('#lib/web3state/invalidation.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/web3state/invalidation.js')>();
	layer.invalidate = original.invalidate as typeof layer.invalidate;
	return { ...original, invalidate: (...tags: [] | [readonly string[]]) => invalidate(...tags) };
});
// The wallet, with an address the state object's source tracks
const wallet = createReactiveState<{ address: `0x${string}` | undefined }>({ address: undefined });
vi.mock('#lib/state/account/wallet.svelte.js', () => ({
	wallet: {
		get address() {
			return wallet.address;
		}
	}
}));

const { waitingTransactions } = await import('#lib/state/account/waitingTransactions.svelte.js');

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** The banner shows the count from now on, as it does on every page: showing it is what reads it */
function shown() {
	stops.push(show(() => waitingTransactions.count));
}

/** The wallet connects as, or switches to, an account (or disconnects) */
function connect(account: `0x${string}` | undefined) {
	wallet.address = account;
	flushSync();
}

beforeEach(() => {
	A = nextAccount();
	B = nextAccount();
	wallet.address = undefined;
	readWaitingTransactionCount.mockReset();
	invalidate.mockReset().mockResolvedValue(undefined);
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
	vi.useRealTimers();
});

describe('waitingTransactions state object', () => {
	it("counts the connected account's transactions waiting to be mined, as the banner shows the count", async () => {
		readWaitingTransactionCount.mockResolvedValue(2);
		connect(A);
		expect(readWaitingTransactionCount).not.toHaveBeenCalled();

		shown();
		await settled();

		expect(readWaitingTransactionCount).toHaveBeenCalledWith(A);
		expect(waitingTransactions.count).toBe(2);
	});

	it("counts the new account's on a switch, and shows none without a wallet", async () => {
		readWaitingTransactionCount.mockImplementation((account) =>
			Promise.resolve(account === A ? 2 : 1)
		);
		connect(A);
		shown();
		await settled();

		connect(B);
		expect(waitingTransactions.count).toBe(0);
		await settled();
		expect(waitingTransactions.count).toBe(1);

		connect(undefined);
		expect(waitingTransactions.count).toBe(0);
	});

	// A landing is seen within a block. The banner ran this from an effect of its own
	it('counts again once a block while some wait, and stops once they land', async () => {
		vi.useFakeTimers();
		readWaitingTransactionCount.mockResolvedValue(1);
		connect(A);
		shown();
		await settled();
		expect(readWaitingTransactionCount).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(readWaitingTransactionCount).toHaveBeenCalledTimes(2);
		readWaitingTransactionCount.mockResolvedValue(0);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(readWaitingTransactionCount).toHaveBeenCalledTimes(3);
		expect(waitingTransactions.count).toBe(0);
		expect(invalidate).toHaveBeenCalledWith();

		await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
		expect(readWaitingTransactionCount).toHaveBeenCalledTimes(3);
	});

	it('counts once for an account with none waiting, however long the banner is up', async () => {
		vi.useFakeTimers();
		readWaitingTransactionCount.mockResolvedValue(0);
		connect(A);
		shown();
		await settled();

		await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
		expect(readWaitingTransactionCount).toHaveBeenCalledTimes(1);
	});

	// A count that failed as the account connected left the banner off for
	// the session, with nothing on screen to say so
	it('counts again by itself after a count that failed', async () => {
		vi.useFakeTimers();
		readWaitingTransactionCount.mockRejectedValueOnce(new Error('rpc down')).mockResolvedValue(2);
		connect(A);
		shown();
		await settled();
		expect(waitingTransactions.count).toBe(0);

		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(waitingTransactions.count).toBe(2);
	});

	// A flow held behind some asks
	it('counts again when asked, though nothing shows the count', async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		connect(A);

		waitingTransactions.refresh();
		await settled();

		expect(waitingTransactions.count).toBe(1);
	});

	it('reads everything again when the waiting transactions land', async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		connect(A);
		shown();
		await settled();
		expect(invalidate).not.toHaveBeenCalled();

		readWaitingTransactionCount.mockResolvedValue(0);
		waitingTransactions.refresh();
		await settled();

		expect(waitingTransactions.count).toBe(0);
		expect(invalidate).toHaveBeenCalledWith();
	});

	// Reading everything again reads the count again too, and replaces the
	// count that told of the landing before it lands. Told by the value held,
	// the landing was told again by each replacement, without end
	it('tells of a landing once, though the count that tells it is read again', async () => {
		invalidate.mockImplementation((...tags) => layer.invalidate!(...tags));
		readWaitingTransactionCount.mockResolvedValue(1);
		connect(A);
		shown();
		await settled();
		readWaitingTransactionCount.mockClear();

		readWaitingTransactionCount.mockResolvedValue(0);
		waitingTransactions.refresh();
		await settled();
		await settled();

		expect(invalidate).toHaveBeenCalledTimes(1);
		expect(waitingTransactions.count).toBe(0);
		// The count that told it, and the one read again after it
		expect(readWaitingTransactionCount).toHaveBeenCalledTimes(2);
	});

	it('reads nothing again while some still wait, or when none ever did', async () => {
		readWaitingTransactionCount.mockResolvedValue(2);
		connect(A);
		shown();
		await settled();
		readWaitingTransactionCount.mockResolvedValue(1);
		waitingTransactions.refresh();
		await settled();

		readWaitingTransactionCount.mockResolvedValue(0);
		connect(B);
		await settled();
		waitingTransactions.refresh();
		await settled();

		expect(invalidate).not.toHaveBeenCalled();
	});

	// Another account's count is its own: a switch to one with none waiting
	// is not the previous one's landing
	it("doesn't take a switch to an account with none waiting for a landing", async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		connect(A);
		shown();
		await settled();

		readWaitingTransactionCount.mockResolvedValue(0);
		connect(B);
		await settled();

		expect(waitingTransactions.count).toBe(0);
		expect(invalidate).not.toHaveBeenCalled();
	});

	// The account's count is kept under the account: what landed while the
	// wallet was away is found out as it comes back
	it("sees on a reconnect that the account's transactions landed while it was disconnected", async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		connect(A);
		shown();
		await settled();

		connect(undefined);
		expect(waitingTransactions.count).toBe(0);
		readWaitingTransactionCount.mockResolvedValue(0);
		connect(A);
		await settled();

		expect(waitingTransactions.count).toBe(0);
		expect(invalidate).toHaveBeenCalledWith();
	});
});
