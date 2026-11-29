import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { invalidate, Web3Query } from '#lib/query/index.js';
import { queryClient } from '#lib/query/cache.js';
import { READ_TIMEOUT_MS } from '#lib/utils/timing.js';

let keys = 0;

describe('the rules both kinds share', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		queryClient.clear();
		errorSpy.mockRestore();
	});

	// The cancel settles later than the replaced read can fail: its failure is
	// not this key's, so it is neither logged nor counted towards the retry's wait
	it('neither logs nor counts the failure of a read it replaced', async () => {
		const older = Promise.withResolvers<number>();
		const newer = Promise.withResolvers<number>();
		const read = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
		const query = new Web3Query<number>({ label: 'read test value', key: ['test', keys++], read });
		void query.refresh();

		await invalidate([]);
		const replacing = query.refresh();
		older.reject(new Error('rpc down'));
		newer.resolve(2);
		await replacing;

		expect(read).toHaveBeenCalledTimes(2);
		expect(query.current).toBe(2);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	describe('the deadline', () => {
		beforeEach(() => vi.useFakeTimers());
		afterEach(() => vi.useRealTimers());

		it('fails a read that never settles, and the next ask reads again', async () => {
			const read = vi
				.fn()
				.mockReturnValueOnce(new Promise<number>(() => {}))
				.mockResolvedValueOnce(2);
			const query = new Web3Query<number>({
				label: 'read test value',
				key: ['test', keys++],
				read
			});
			void query.refresh();

			await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
			expect(query.loading).toBe(true);
			await vi.advanceTimersByTimeAsync(1);
			expect(query.loading).toBe(false);
			expect(query.error?.message).toBe('Failed to read test value: no answer in 120 s');

			await query.refresh();
			expect(read).toHaveBeenCalledTimes(2);
			expect(query.current).toBe(2);
		});

		// Every tick joined the read in progress, so the value was never read again
		it('frees a poll held by a read that never settles', async () => {
			const read = vi
				.fn()
				.mockReturnValueOnce(new Promise<number>(() => {}))
				.mockResolvedValue(3);
			const query = new Web3Query<number>({
				label: 'read test value',
				key: ['test', keys++],
				read
			});
			const stop = query.refreshEvery(1000);

			await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1000);
			expect(read).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(2000);

			expect(read.mock.calls.length).toBeGreaterThan(1);
			expect(query.current).toBe(3);
			stop();
		});

		it('leaves no deadline behind once a read has landed', async () => {
			const query = new Web3Query<number>({
				label: 'read test value',
				key: ['test', keys++],
				read: () => Promise.resolve(1)
			});
			const before = vi.getTimerCount();
			await query.refresh();

			expect(vi.getTimerCount()).toBe(before);
		});
	});
});
