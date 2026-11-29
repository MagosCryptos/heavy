import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { everyBlock, invalidate, Web3Value } from '#lib/query/index.js';
import type { Web3ValueOptions } from '#lib/query/web3Value.svelte.js';
import { BLOCK_TIME_MS, retryDelay } from '#lib/utils/timing.js';
import { emptyCache } from '../../mocks/queryCache.js';
import { show } from '../../mocks/show.svelte.js';

let keys = 0;

describe('Web3Value', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;
	let stops: (() => void)[] = [];
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		// The last effect's leaving is counted a microtask later
		await tick();
		emptyCache();
		errorSpy.mockRestore();
		vi.useRealTimers();
	});

	// The input is a $state the source reads, as a store's reads the wallet
	function create<T>(
		read: (input: number) => Promise<T>,
		options: Partial<Web3ValueOptions<T>> = {},
		initial: number | null = 1
	) {
		const input = $state({ value: initial });
		const id = keys++;
		const value = new Web3Value<T>({
			label: 'read test value',
			source: () => {
				const n = input.value;
				return n === null ? null : { key: ['test', id, n], read: () => read(n) };
			},
			...options
		});
		return {
			value,
			set(next: number | null) {
				input.value = next;
				flushSync();
			},
			/** A page shows it from now on, until the stop this returns */
			shown() {
				const stop = show(() => value.current);
				stops.push(stop);
				return stop;
			}
		};
	}

	describe('shown', () => {
		it('reads nothing until something shows it', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(read);

			expect(value.current).toBeNull();
			await tick();

			expect(read).not.toHaveBeenCalled();
		});

		it('reads as it comes to be shown, and holds what the read brings', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n * 10));
			const { value, shown } = create(read);

			shown();
			expect(value.loading).toBe(true);
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(value.current).toBe(10);
			expect(value.loading).toBe(false);
			expect(value.updatedAt).toBeInstanceOf(Date);
		});

		it.each(['loading', 'error', 'updatedAt'] as const)(
			'is shown by a page that reads only its %s',
			async (field) => {
				const read = vi.fn(() => Promise.resolve(1));
				const { value } = create(read);

				stops.push(show(() => value[field]));
				await tick();

				expect(read).toHaveBeenCalledTimes(1);
			}
		);

		// A store hands its pages a $derived of the value, not the value
		it('is shown by a page that reads a $derived of it', async () => {
			const read = vi.fn(() => Promise.resolve(7));
			const { value } = create(read);
			const doubled = $derived((value.current ?? 0) * 2);

			stops.push(show(() => doubled));
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(doubled).toBe(14);
		});

		it('is read once for two pages that show it at once, and until the last of them is gone', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: 1000 });
			const first = shown();
			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			first();
			await tick(1000);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads again each time it comes to be shown, when it has no period', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read);
			const stop = shown();
			await tick();

			stop();
			await tick();
			shown();
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads nothing, and holds nothing, while its source names nothing', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value, shown, set } = create(read, {}, null);
			shown();
			await tick();
			expect(read).not.toHaveBeenCalled();
			expect(value.current).toBeNull();

			set(4);
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(value.current).toBe(1);
		});
	});

	describe('its key', () => {
		it('reads the key its source turns to, and shows nothing of the one before meanwhile', async () => {
			const slow = Promise.withResolvers<string>();
			const read = vi.fn((n: number) => (n === 1 ? Promise.resolve('first') : slow.promise));
			const { value, shown, set } = create(read);
			shown();
			await tick();
			expect(value.current).toBe('first');

			set(2);

			expect(value.current).toBeNull();
			expect(value.loading).toBe(true);
			slow.resolve('second');
			await tick();
			expect(value.current).toBe('second');
		});

		// The account changed while no page showed the deposits: whoever reads
		// them next must not get the account before's
		it('is the key named now for a reader that shows nothing, too', async () => {
			const { value, shown, set } = create((n) => Promise.resolve(`value ${n}`));
			const stop = shown();
			await tick();
			stop();
			await tick();
			expect(value.current).toBe('value 1');

			set(2);

			expect(value.current).toBeNull();
			expect(value.updatedAt).toBeNull();
		});

		it('reads nothing again when its source runs again and names the same key', async () => {
			const rebuilt = $state({ count: 0 });
			const read = vi.fn(() => Promise.resolve(1));
			const id = keys++;
			const value = new Web3Value({
				label: 'read test value',
				source: () => {
					void rebuilt.count;
					return { key: ['test', id], read };
				}
			});
			stops.push(show(() => value.current));
			await tick();

			rebuilt.count++;
			flushSync();
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('shows a key it comes back to at once, and reads it again', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n));
			const { value, shown, set } = create(read);
			shown();
			await tick();
			set(2);
			await tick();

			set(1);

			expect(value.current).toBe(1);
			expect(value.loading).toBe(true);
			expect(read).toHaveBeenCalledTimes(3);
		});

		it('is shared: two values that name one key make one read, and both hold it', async () => {
			const read = vi.fn(() => Promise.resolve({ rows: 1 }));
			const shared = { key: ['test', keys++], read };
			const one = new Web3Value({ label: 'read test value', source: () => shared });
			const other = new Web3Value({ label: 'read test value', source: () => shared });

			stops.push(show(() => [one.current, other.current]));
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(other.current).toBe(one.current);
		});

		it("hands a read what its key last held, never another key's", async () => {
			const seen: (number | null)[] = [];
			const id = keys++;
			const input = $state({ value: 1 });
			const value = new Web3Value<number>({
				label: 'read test value',
				source: () => {
					const n = input.value;
					return {
						key: ['test', id, n],
						read: (previous) => {
							seen.push(previous);
							return Promise.resolve(n);
						}
					};
				}
			});
			stops.push(show(() => value.current));
			await tick();
			input.value = 2;
			flushSync();
			await tick();

			value.refresh();
			await tick();

			expect(seen).toEqual([null, null, 2]);
		});

		it('forgets a key once nothing shows it, when told to', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n));
			const { value, shown, set } = create(read, { forgetUnshown: true });
			shown();
			await tick();
			set(2);
			await tick();

			set(1);

			expect(value.current).toBeNull();
		});

		it('keeps the object it holds when a read again brings an equal one', async () => {
			const { value, shown } = create(() => Promise.resolve({ rows: [1n, 2n] }));
			shown();
			await tick();
			const held = value.current;

			value.refresh();
			await tick();

			expect(value.current).toBe(held);
		});
	});

	describe('every', () => {
		it('reads again at its period while it is shown, and not once nothing shows it', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: 1000 });
			const stop = shown();
			await tick();
			await tick(1000);
			expect(read).toHaveBeenCalledTimes(2);

			stop();
			await tick(5000);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is read once a block on the block clock, with whatever else is', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: BLOCK_TIME_MS });
			shown();
			await tick();

			await tick(BLOCK_TIME_MS - 1);
			expect(read).toHaveBeenCalledTimes(1);
			await tick(1);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('joins the beat already running: its read goes out with the others, not a block after it was shown', async () => {
			const stopBeat = everyBlock(() => {});
			stops.push(stopBeat);
			await tick(BLOCK_TIME_MS / 2);
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: BLOCK_TIME_MS });
			shown();
			await tick();

			await tick(BLOCK_TIME_MS / 2);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads nothing as it comes to be shown again while the value is younger than its period', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: 1000 });
			const stop = shown();
			await tick();
			stop();
			await tick(999);

			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			stops.splice(0).forEach((each) => each());
			await tick(1);
			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(2);
		});
	});

	describe('freshFor', () => {
		it('reads once for good with Infinity, however often it comes to be shown', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { freshFor: Infinity });
			const stop = shown();
			await tick();
			stop();
			await tick(60 * 60_000);

			shown();
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads a value a transaction has landed since, as it comes to be shown', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { freshFor: Infinity, invalidatedBy: 'earn' });
			const stop = shown();
			await tick();
			stop();
			await tick();
			await invalidate(['earn']);
			expect(read).toHaveBeenCalledTimes(1);

			shown();
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads again as it comes to be shown when a read has failed since the value it holds', async () => {
			const read = vi
				.fn(() => Promise.resolve(2))
				.mockResolvedValueOnce(1)
				.mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { freshFor: Infinity });
			const stop = shown();
			await tick();
			value.refresh();
			await tick();
			expect(value.current).toBe(1);
			stop();
			await tick();

			shown();
			await tick();

			expect(value.current).toBe(2);
		});

		it('reads again as it comes to be shown when the last read failed', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { freshFor: Infinity });
			const stop = shown();
			await tick();
			expect(value.error?.message).toBe('rpc down');
			stop();
			await tick();

			shown();
			await tick();

			expect(value.current).toBe(1);
			expect(value.error).toBeNull();
		});
	});

	describe('invalidatedBy', () => {
		it('reads again when its kind of data changes while it is shown, keeping the value meanwhile', async () => {
			const fresh = Promise.withResolvers<number>();
			const read = vi.fn(() => fresh.promise).mockResolvedValueOnce(1);
			const { value, shown } = create(read, { invalidatedBy: 'earn' });
			shown();
			await tick();

			const refreshed = invalidate(['earn']);
			expect(value.current).toBe(1);
			expect(value.loading).toBe(true);
			fresh.resolve(2);
			await refreshed;

			expect(value.current).toBe(2);
		});

		it('leaves it alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { invalidatedBy: 'earn' });
			shown();
			await tick();

			await invalidate(['loans']);

			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	describe('after a failure', () => {
		const rpcDown = () => Promise.reject(new Error('rpc down'));

		it('keeps the last value, and says why the read failed', async () => {
			const read = vi.fn<() => Promise<number>>(rpcDown).mockResolvedValueOnce(1);
			const { value, shown } = create(read);
			shown();
			await tick();

			value.refresh();
			await tick();

			expect(value.current).toBe(1);
			expect(value.error?.message).toBe('rpc down');
			expect(errorSpy).toHaveBeenCalledTimes(1);
		});

		it('shows nothing while its failure stands with dropOnFailure, and the value again once a read lands', async () => {
			const read = vi
				.fn(() => Promise.resolve(2))
				.mockResolvedValueOnce(1)
				.mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { dropOnFailure: true });
			shown();
			await tick();

			value.refresh();
			await tick();
			expect(value.current).toBeNull();
			expect(value.updatedAt).toBeNull();

			value.refresh();
			await tick();
			expect(value.current).toBe(2);
		});

		it('reads again on its own with retry, while it is shown', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { retry: true });
			shown();
			await tick();

			await tick(retryDelay(1) - 1);
			expect(read).toHaveBeenCalledTimes(1);
			await tick(1);

			expect(value.current).toBe(1);
		});

		it('reads nothing on its own without retry, or once nothing shows it', async () => {
			const plain = create(vi.fn(rpcDown));
			const retried = create(vi.fn(rpcDown), { retry: true });
			plain.shown();
			const stop = retried.shown();
			await tick();
			stop();
			await tick();

			await tick(10 * 60_000);

			expect(errorSpy).toHaveBeenCalledTimes(2);
			expect(vi.getTimerCount()).toBe(0);
		});
	});

	describe('asked by what shows nothing', () => {
		it('freshValue reads now and resolves with the value, or rejects with the failure', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value } = create(read);

			await expect(value.freshValue()).rejects.toThrow('rpc down');
			await expect(value.freshValue()).resolves.toBe(1);
		});

		it('freshValue rejects while there is nothing to read', async () => {
			const { value } = create(() => Promise.resolve(1), {}, null);

			await expect(value.freshValue()).rejects.toThrow(
				'Failed to read test value: nothing is asked for'
			);
		});

		it('loadedValue hands back the value held without reading, and reads when there is none', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(read);

			await expect(value.loadedValue()).resolves.toBe(1);
			await expect(value.loadedValue()).resolves.toBe(1);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('an effect that asks is not run again by what the read brings', async () => {
			const { value } = create(() => Promise.resolve(1));
			let runs = 0;
			stops.push(
				show(() => {
					runs++;
					value.refresh();
					void value.freshValue();
				})
			);

			await tick();
			flushSync();

			expect(runs).toBe(1);
		});
	});

	// What it asked for is no longer shown: sending the rest of it is waste
	it('stops a read that takes its signal once nothing shows it', async () => {
		const signals: AbortSignal[] = [];
		const id = keys++;
		const value = new Web3Value<number>({
			label: 'read test value',
			source: () => ({
				key: ['test', id],
				read: (_previous, { signal }) => {
					signals.push(signal);
					return new Promise<number>(() => {});
				}
			})
		});
		const stop = show(() => value.current);
		expect(signals[0]!.aborted).toBe(false);

		stop();
		await tick();

		expect(signals[0]!.aborted).toBe(true);
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
