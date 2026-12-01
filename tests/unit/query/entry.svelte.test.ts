import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { invalidate, Web3Value, type ReaderContext } from '#lib/query/index.js';
import { entryFor, readerKey } from '#lib/query/cache.svelte.js';
import { emptyCache, show } from '#lib/query/testing.svelte.js';
import { config } from '#lib/query/config.js';
import { settled } from '../../mocks/settled.js';

// The timings the layer was told (tests/setup.ts)
const { readTimeoutMs: READ_TIMEOUT_MS } = config;

// Read by nothing but the test: with no period, and after a transaction only
// when the test says one changed it (`invalidate(['legacy'])`)
const alone = { every: Infinity, invalidatedBy: 'legacy' } as const;

/**
 * A value under a key of its own, with the key: made from a reader of its
 * own, which calls `read` with what the value last held and the read's context
 */
function keyed<T>(
	read: (previous: T | null, context: ReaderContext<T>) => Promise<T>,
	options: { every?: number } = {}
) {
	const readWith = (context: ReaderContext<T>) => read(context.previous, context);
	const value = new Web3Value({
		label: 'read test value',
		readWith,
		of: () => [],
		...alone,
		...options
	});
	return Object.assign(value, { key: [readerKey(readWith), []] });
}

// What an ask of a key does, whichever kind of value asks (cache.svelte.ts)
describe('the rules of a key', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		emptyCache();
		errorSpy.mockRestore();
	});

	// The cancel settles later than the replaced read can fail: its failure is
	// not this key's, so it is neither logged nor counted towards the retry's wait
	it('neither logs nor counts the failure of a read it replaced', async () => {
		const older = Promise.withResolvers<number>();
		const newer = Promise.withResolvers<number>();
		const read = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
		const query = keyed<number>(read);
		query.refresh();

		await invalidate(['legacy']);
		const replacing = query.freshValue();
		older.reject(new Error('rpc down'));
		newer.resolve(2);
		await replacing;

		expect(read).toHaveBeenCalledTimes(2);
		expect(query.current).toBe(2);
		expect(errorSpy).not.toHaveBeenCalled();
	});

	// A transaction's refreshes all ask in one turn (`invalidate` runs them
	// together), so two of them replace the same read. Both wait on the read
	// that replaced it, and on the one that replaces that in turn
	it('answers every ask that replaced a read with the newest read, when that one is replaced too', async () => {
		const reads: PromiseWithResolvers<string>[] = [];
		const read = vi.fn(() => {
			const started = Promise.withResolvers<string>();
			reads.push(started);
			return started.promise;
		});
		const query = keyed<string>(read);
		const first = query.freshValue();
		reads[0]!.resolve('before');
		await first;

		query.refresh();
		await invalidate(['legacy']);
		const asks = [query.freshValue(), query.freshValue()];
		await settled();
		await invalidate(['legacy']);
		asks.push(query.freshValue());
		await settled();
		reads.at(-1)!.resolve('after');

		expect(await Promise.all(asks)).toEqual(['after', 'after', 'after']);
	});

	// The failure shown is the key's own, also while someone else reads it
	it('shows no failure of the key it left while the key it turned to is read by another', async () => {
		const pending = Promise.withResolvers<string>();
		const read = (name: string) =>
			name === 'down' ? Promise.reject(new Error('rpc down')) : pending.promise;
		const input = $state({ name: 'down' });
		const query = new Web3Value({
			label: 'read test value',
			read,
			of: () => [input.name],
			...alone
		});
		const other = new Web3Value({ label: 'read test value', read, of: () => ['up'], ...alone });
		await query.freshValue().catch(() => {});
		expect(query.error?.message).toBe('rpc down');

		other.refresh();
		input.name = 'up';
		flushSync();

		expect(query.loading).toBe(true);
		expect(query.error).toBeNull();
		pending.resolve('landed');
		await settled();
		expect(query.current).toBe('landed');
	});

	// A read that heeds it stops sending requests once nothing will apply them
	describe('the signal', () => {
		function heeding() {
			const signals: AbortSignal[] = [];
			const read = vi.fn((_previous: number | null, { signal }: ReaderContext<number>) => {
				signals.push(signal);
				return new Promise<number>(() => {});
			});
			const query = keyed(read);
			return { query, signals };
		}

		it('is aborted when the read is replaced after a transaction', async () => {
			const { query, signals } = heeding();
			query.refresh();
			expect(signals[0]!.aborted).toBe(false);

			await invalidate(['legacy']);
			query.refresh();
			await vi.waitFor(() => expect(signals).toHaveLength(2));

			expect(signals[0]!.aborted).toBe(true);
			expect(signals[1]!.aborted).toBe(false);
		});

		it('is aborted when the key is emptied', () => {
			const { query, signals } = heeding();
			query.refresh();

			entryFor(query.key).reset();

			expect(signals[0]!.aborted).toBe(true);
		});

		it('is aborted when the read passes its deadline', async () => {
			vi.useFakeTimers();
			try {
				const { query, signals } = heeding();
				query.refresh();

				await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);

				expect(signals[0]!.aborted).toBe(true);
				expect(signals[0]!.reason).toBe(query.error);
			} finally {
				vi.useRealTimers();
			}
		});
	});

	describe('the deadline', () => {
		beforeEach(() => vi.useFakeTimers());
		afterEach(() => vi.useRealTimers());

		it('fails a read that never settles, and the next ask reads again', async () => {
			const read = vi
				.fn()
				.mockReturnValueOnce(new Promise<number>(() => {}))
				.mockResolvedValueOnce(2);
			const query = keyed<number>(read);
			query.refresh();

			await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
			expect(query.loading).toBe(true);
			await vi.advanceTimersByTimeAsync(1);
			expect(query.loading).toBe(false);
			expect(query.error?.message).toBe('Failed to read test value: no answer in 120 s');

			await query.freshValue();
			expect(read).toHaveBeenCalledTimes(2);
			expect(query.current).toBe(2);
		});

		// Every tick joined the read in progress, so the value was never read again
		it('frees a poll held by a read that never settles', async () => {
			const read = vi
				.fn()
				.mockReturnValueOnce(new Promise<number>(() => {}))
				.mockResolvedValue(3);
			const query = keyed<number>(read, { every: 1000 });
			const stop = show(() => query.current);

			await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1000);
			expect(read).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(2000);

			expect(read.mock.calls.length).toBeGreaterThan(1);
			expect(query.current).toBe(3);
			stop();
		});

		it('leaves no deadline behind for a read it replaced', async () => {
			const never = new Promise<number>(() => {});
			const read = vi.fn().mockReturnValueOnce(never).mockResolvedValueOnce(2);
			const query = keyed<number>(read);
			const before = vi.getTimerCount();
			query.refresh();
			await invalidate(['legacy']);

			await query.freshValue();

			expect(vi.getTimerCount()).toBe(before);
		});

		it('leaves no deadline behind once a read has landed', async () => {
			const query = keyed<number>(() => Promise.resolve(1));
			const before = vi.getTimerCount();
			await query.freshValue();

			expect(vi.getTimerCount()).toBe(before);
		});
	});
});
