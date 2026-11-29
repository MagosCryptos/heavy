import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DATA_TAGS } from '#lib/query/invalidation.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

/**
 * The connected account's transactions not yet mined, from any app: the
 * banner's count. The app can't tell what they change, so when they land
 * everything is read again.
 */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

const readWaitingTransactionCount = vi.fn<(account: string) => Promise<number>>();
vi.mock('#lib/internals/web3/index.js', () => ({
	readWaitingTransactionCount: (account: string) => readWaitingTransactionCount(account)
}));
const invalidate = vi.fn<(tags: readonly string[]) => Promise<void>>();
vi.mock('#lib/query/invalidation.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/query/invalidation.js')>()),
	invalidate: (tags: readonly string[]) => invalidate(tags)
}));

const { waitingTransactions } = await import('#lib/stores/account/waitingTransactions.svelte.js');
const { registeredAccountStores } = await import('#lib/stores/account/accountStores.js');

beforeEach(() => {
	waitingTransactions.clear();
	readWaitingTransactionCount.mockReset();
	invalidate.mockReset().mockResolvedValue(undefined);
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('waitingTransactions store', () => {
	it("counts the account's transactions waiting to be mined", async () => {
		readWaitingTransactionCount.mockResolvedValue(2);

		waitingTransactions.refresh(A);
		await settled();

		expect(readWaitingTransactionCount).toHaveBeenCalledWith(A);
		expect(waitingTransactions.count).toBe(2);
	});

	it('reads everything again when the waiting transactions land', async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		waitingTransactions.refresh(A);
		await settled();
		expect(invalidate).not.toHaveBeenCalled();

		readWaitingTransactionCount.mockResolvedValue(0);
		waitingTransactions.refresh(A);
		await settled();

		expect(waitingTransactions.count).toBe(0);
		expect(invalidate).toHaveBeenCalledWith(DATA_TAGS);
	});

	it('reads nothing again while some still wait, or when none ever did', async () => {
		readWaitingTransactionCount.mockResolvedValue(2);
		waitingTransactions.refresh(A);
		await settled();
		readWaitingTransactionCount.mockResolvedValue(1);
		waitingTransactions.refresh(A);
		await settled();

		readWaitingTransactionCount.mockResolvedValue(0);
		waitingTransactions.refresh(B);
		await settled();
		waitingTransactions.refresh(B);
		await settled();

		expect(invalidate).not.toHaveBeenCalled();
	});

	// Another account's count is its own: a switch to one with none waiting
	// is not the previous one's landing
	it("doesn't take a switch to an account with none waiting for a landing", async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		waitingTransactions.refresh(A);
		await settled();

		readWaitingTransactionCount.mockResolvedValue(0);
		waitingTransactions.refresh(B);
		await settled();

		expect(waitingTransactions.count).toBe(0);
		expect(invalidate).not.toHaveBeenCalled();
	});

	// The banner watches while some wait: a landing is seen within a block
	it('counts again once a block while watched, until stopped', async () => {
		vi.useFakeTimers();
		try {
			readWaitingTransactionCount.mockResolvedValue(1);
			waitingTransactions.refresh(A);
			await settled();
			const stop = waitingTransactions.keepFresh();
			await vi.advanceTimersByTimeAsync(0);
			const reads = readWaitingTransactionCount.mock.calls.length;

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(readWaitingTransactionCount).toHaveBeenCalledTimes(reads);
			await vi.advanceTimersByTimeAsync(1);
			expect(readWaitingTransactionCount).toHaveBeenCalledTimes(reads + 1);

			stop();
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(readWaitingTransactionCount).toHaveBeenCalledTimes(reads + 1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('is dropped with the account', async () => {
		readWaitingTransactionCount.mockResolvedValue(1);
		waitingTransactions.refresh(A);
		await settled();

		expect(registeredAccountStores().has(waitingTransactions)).toBe(true);
		waitingTransactions.clear();

		expect(waitingTransactions.count).toBe(0);
		// What was counted before the clear is no landing either
		readWaitingTransactionCount.mockResolvedValue(0);
		waitingTransactions.refresh(A);
		await settled();
		expect(invalidate).not.toHaveBeenCalled();
	});
});
