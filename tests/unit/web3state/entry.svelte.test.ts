import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { invalidate, Web3Value, type ReaderContext } from '#lib/web3state/index.js';
import { entries, entryFor, hashKey, valueKey } from '#lib/web3state/cache.svelte.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';
import { config } from '#lib/web3state/config.js';
import { collect } from '../../mocks/collector.js';
import { settled } from '../../mocks/settled.js';

// The timings the layer was told (tests/setup.ts)
const { readTimeoutMs: READ_TIMEOUT_MS, retryDelay } = config;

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
	return Object.assign(value, { key: valueKey(1, readWith, []) });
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

	it('fails for the first time again once the key was emptied: logged, and retried as soon', async () => {
		vi.useFakeTimers();
		try {
			const read = vi.fn().mockRejectedValue(new Error('rpc down'));
			const query = keyed<number>(read);
			const stop = show(() => query.current);
			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(read).toHaveBeenCalledTimes(2);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			entryFor(query.key).reset();
			query.refresh();
			await settled();
			expect(errorSpy).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(read).toHaveBeenCalledTimes(4);
			stop();
		} finally {
			vi.useRealTimers();
		}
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
			// As the platform says a stop: what a `fetch` handed the signal rejects with
			expect(signals[0]!.reason).toMatchObject({
				name: 'AbortError',
				message: 'Failed to read test value: replaced by a newer read'
			});
			expect(signals[1]!.aborted).toBe(false);
		});

		it('is aborted when the key is emptied', () => {
			const { query, signals } = heeding();
			query.refresh();

			entryFor(query.key).reset();

			expect(signals[0]!.aborted).toBe(true);
			expect(signals[0]!.reason.name).toBe('AbortError');
		});

		it('is aborted when the read passes its deadline', async () => {
			vi.useFakeTimers();
			try {
				const { query, signals } = heeding();
				query.refresh();

				await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);

				expect(signals[0]!.aborted).toBe(true);
				expect(signals[0]!.reason).toBe(query.error);
				expect(query.error?.name).toBe('TimeoutError');
			} finally {
				vi.useRealTimers();
			}
		});
	});

	// A reader may throw anything. The failure a value holds is an Error, and
	// what was thrown is its cause: until 2026-12-25 it was lost
	it('keeps what a reader threw that is no Error as the cause of the failure', async () => {
		const thrown = { code: 429, body: 'slow down' };
		const query = keyed<number>(() => Promise.reject(thrown));

		await query.freshValue().catch(() => {});

		expect(query.error).toBeInstanceOf(Error);
		expect(query.error?.message).toBe('Failed to read test value');
		expect(query.error?.cause).toBe(thrown);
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
			expect(query.reading).toBe(true);
			await vi.advanceTimersByTimeAsync(1);
			expect(query.reading).toBe(false);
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

	// An entry is its key's for as long as anything has it (cache.svelte.ts)
	describe('what the cache keeps', () => {
		const KEYS = 20;

		// A value read for what is typed, turned to one key after another
		async function typedPast(read: (n: number) => Promise<number>) {
			const input = $state({ n: 0 });
			const value = new Web3Value({
				label: 'read test value',
				read,
				of: () => [input.n],
				...alone,
				forgetUnshown: true
			});
			const stop = show(() => value.current);
			for (let n = 1; n < KEYS; n++) {
				// Each key's read lands before the next is turned to
				await settled();
				input.n = n;
				flushSync();
			}
			await settled();
			stop();
			await settled();
			return value;
		}

		const hashes = (read: object) =>
			Array.from({ length: KEYS }, (_, n) => hashKey(valueKey(1, read, [n])));
		const held = (read: object) =>
			hashes(read).filter((hash) => entries.get(hash)?.deref() !== undefined);

		it('lets go of an entry that holds nothing once no value names its key', async () => {
			const read = async (n: number) => n;
			const value = await typedPast(read);

			// The key it names still is its own
			await vi.waitFor(async () => {
				await collect();
				expect(held(read).length).toBeLessThanOrEqual(1);
			});
			expect(value.current).toBeNull();
		});

		// Named and never read: by a value an event handler reads, which shows nothing
		it('lets go of an entry that was only ever named', async () => {
			const read = async (n: number) => n;
			const input = $state({ n: 0 });
			const value = new Web3Value({
				label: 'read test value',
				read,
				of: () => [input.n],
				...alone
			});
			for (let n = 1; n < KEYS; n++) {
				input.n = n;
				expect(value.current).toBeNull();
			}

			await vi.waitFor(async () => {
				await collect();
				expect(held(read).length).toBeLessThanOrEqual(1);
			});
		});

		it('takes the key of an entry it let go of out of the map', async () => {
			const read = async (n: number) => n;
			await typedPast(read);

			await vi.waitFor(async () => {
				await collect();
				expect(hashes(read).filter((hash) => entries.has(hash)).length).toBeLessThanOrEqual(1);
			});
		});

		it('keeps an entry that holds a value, for a visit back, though no value names its key', async () => {
			const input = $state({ n: 1 });
			const value = new Web3Value({
				label: 'read test value',
				read: async (n: number) => ({ n }),
				of: () => [input.n],
				...alone
			});
			const stop = show(() => value.current);
			await settled();
			input.n = 2;
			flushSync();
			await settled();

			await collect();
			input.n = 1;
			flushSync();

			// At once: the read of the visit back has not landed
			expect(value.current).toEqual({ n: 1 });
			stop();
			await settled();
		});
	});
});
