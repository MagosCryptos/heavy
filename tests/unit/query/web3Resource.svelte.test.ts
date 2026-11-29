import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { invalidate, Web3Resource } from '#lib/query/index.js';
import type { KeyedRead } from '#lib/query/index.js';
import type { Web3ResourceOptions } from '#lib/query/web3Resource.svelte.js';
import { INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

// A read that the test settles by hand, to control the order responses land in.
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// Lets queued promise callbacks run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Web3Resource', () => {
	let destroy: (() => void) | undefined;
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		destroy?.();
		destroy = undefined;
		errorSpy.mockRestore();
		vi.useRealTimers();
	});

	let queries = 0;

	// The input is a $state the source reads, so changing it re-runs the effect.
	// A bare read is keyed by the input, and forgotten once another is shown
	function create<T>(
		source: (input: number) => (() => Promise<T>) | KeyedRead<T> | null,
		options: Partial<Web3ResourceOptions<T>> = {},
		initial = 1
	) {
		const input = $state({ value: initial });
		const id = queries++;
		let value!: Web3Resource<T>;
		destroy = $effect.root(() => {
			value = new Web3Resource({
				label: 'read test value',
				forgetUnshown: true,
				...options,
				source: () => {
					const n = input.value;
					const read = source(n);
					return typeof read === 'function' ? { key: ['test', id, n], read } : read;
				}
			});
		});
		flushSync();
		return {
			value,
			input,
			set(next: number) {
				input.value = next;
				flushSync();
			}
		};
	}

	it('reads the value for the current inputs', async () => {
		const { value } = create((n) => () => Promise.resolve(n * 10));
		expect(value.loading).toBe(true);
		await settle();
		expect(value.current).toBe(10);
		expect(value.loading).toBe(false);
		expect(value.error).toBeNull();
	});

	it('is null and reads nothing when the source returns null', async () => {
		const read = vi.fn();
		const { value, set } = create((n) => (n > 0 ? read : null), {}, 0);
		await settle();
		expect(value.current).toBeNull();
		expect(value.loading).toBe(false);
		expect(read).not.toHaveBeenCalled();

		set(5);
		set(0);
		await settle();
		expect(value.current).toBeNull();
	});

	it('never applies a response for inputs that have since changed', async () => {
		const first = deferred<string>();
		const second = deferred<string>();
		const { value, set } = create((n) => () => (n === 1 ? first.promise : second.promise));

		set(2);
		second.resolve('second');
		await settle();
		expect(value.current).toBe('second');

		// The slower, older response lands last and must be dropped.
		first.resolve('first');
		await settle();
		expect(value.current).toBe('second');
	});

	it('clears the old value as soon as the inputs change', async () => {
		const pending = deferred<number>();
		const { value, set } = create((n) => () => (n === 1 ? Promise.resolve(1) : pending.promise));
		await settle();
		expect(value.current).toBe(1);

		set(2);
		expect(value.current).toBeNull();
		expect(value.loading).toBe(true);
	});

	it('keeps the old value while new inputs read when keepWhileLoading is set', async () => {
		const pending = deferred<number>();
		const { value, set } = create((n) => () => (n === 1 ? Promise.resolve(1) : pending.promise), {
			keepWhileLoading: true
		});
		await settle();

		set(2);
		expect(value.current).toBe(1);
		pending.resolve(2);
		await settle();
		expect(value.current).toBe(2);
	});

	// The key it leaves was never read, and neither is nothing: both hold no
	// value, and what was kept for the one is not shown for the other
	it('shows nothing once there is nothing to read for, though the last value was kept for a key that still waited', async () => {
		vi.useFakeTimers();
		const { value, set } = create((n) => (n === 0 ? null : () => Promise.resolve(n)), {
			debounce: true,
			keepWhileLoading: true
		});
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(value.current).toBe(1);

		set(2);
		expect(value.current).toBe(1);
		set(0);

		expect(value.current).toBeNull();
		expect(value.updatedAt).toBeNull();
	});

	it('keeps no old value over a key whose last read failed, while it is read again', async () => {
		const again = deferred<number>();
		const read = vi
			.fn<(n: number) => Promise<number>>((n) => Promise.resolve(n))
			.mockRejectedValueOnce(new Error('rpc down'))
			.mockReturnValueOnce(Promise.resolve(2))
			.mockReturnValueOnce(again.promise);
		const { value, set } = create((n) => () => read(n), {
			keepWhileLoading: true,
			forgetUnshown: false
		});
		await settle();
		set(2);
		await settle();
		expect(value.current).toBe(2);

		set(1);

		expect(value.loading).toBe(true);
		expect(value.current).toBeNull();
	});

	// Two resources show one key, and the other's terms reverted: the value
	// kept from before this key was first read is not this key's to show again
	it('keeps no old value once the key it turned to has been read, though the key is emptied after', async () => {
		let answers = true;
		const shared = {
			key: ['shared', queries++],
			read: () => (answers ? Promise.resolve(2) : new Promise<number>(() => {}))
		};
		const { value, set } = create<number>((n) => (n === 1 ? () => Promise.resolve(1) : shared), {
			keepWhileLoading: true
		});
		await settle();
		const stopOther = $effect.root(() => {
			new Web3Resource<number>({
				label: 'read test value',
				quoteBound: true,
				source: () => shared
			});
		});
		flushSync();
		set(2);
		await settle();
		expect(value.current).toBe(2);

		answers = false;
		await invalidate(['quotes']);
		flushSync();
		const shown = value.current;
		stopOther();

		expect(shown).toBeNull();
	});

	it('reads once, when typing stops, for a refresh while it waits', async () => {
		vi.useFakeTimers();
		const read = vi.fn(() => Promise.resolve(1));
		const { value } = create(() => read, { debounce: true });

		value.refresh();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(read).toHaveBeenCalledTimes(1);
	});

	it('stops waiting, and reads nothing, when there is nothing to read for', async () => {
		vi.useFakeTimers();
		const read = vi.fn(() => Promise.resolve(1));
		const { value, set } = create((n) => (n === 1 ? read : null), { debounce: true });
		expect(value.loading).toBe(true);

		set(2);
		expect(value.loading).toBe(false);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(read).not.toHaveBeenCalled();
	});

	it('debounces: rapid input changes make one read, for the last inputs', async () => {
		vi.useFakeTimers();
		const read = vi.fn((n: number) => Promise.resolve(n));
		const { value, set } = create((n) => () => read(n), { debounce: true });

		set(2);
		set(3);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
		expect(read).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		expect(read).toHaveBeenCalledTimes(1);
		expect(read).toHaveBeenCalledWith(3);
		expect(value.current).toBe(3);
	});

	it('logs a failed read, clears the value and flags it', async () => {
		const { value, set } = create(
			(n) => () => (n === 1 ? Promise.resolve(1) : Promise.reject(new Error('rpc down')))
		);
		await settle();

		set(2);
		await settle();
		expect(value.current).toBeNull();
		expect(value.error).not.toBeNull();
		expect(value.loading).toBe(false);
		expect(errorSpy).toHaveBeenCalledWith('Failed to read test value:', expect.any(Error));
	});

	// The leverage quote reports a size the exchange can't fill differently
	// from the RPC being down, and needs the error to tell them apart
	it('keeps the error of a failed read until the next read starts', async () => {
		const rpcDown = new Error('rpc down');
		const { value, set } = create((n) =>
			n === 2 ? () => Promise.reject(rpcDown) : () => Promise.resolve(n)
		);
		await settle();
		expect(value.error).toBeNull();

		set(2);
		await settle();
		expect(value.error).toBe(rpcDown);

		set(3);
		expect(value.error).toBeNull();
		await settle();
		expect(value.current).toBe(3);
	});

	it('treats a read that throws synchronously as a failure', async () => {
		const { value } = create(() => () => {
			throw new Error('bad input');
		});
		await settle();
		expect(value.error).not.toBeNull();
		expect(value.current).toBeNull();
	});

	it('refresh() reloads the same inputs without clearing the value first', async () => {
		let balance = 100;
		const { value } = create(() => () => Promise.resolve(balance));
		await settle();
		expect(value.current).toBe(100);

		balance = 40;
		value.refresh();
		flushSync();
		expect(value.current).toBe(100);
		expect(value.loading).toBe(true);
		await settle();
		expect(value.current).toBe(40);
	});

	it('keeps the value when a refresh fails', async () => {
		let fail = false;
		const { value } = create(
			() => () => (fail ? Promise.reject(new Error('rpc down')) : Promise.resolve(7))
		);
		await settle();

		fail = true;
		value.refresh();
		flushSync();
		await settle();
		expect(value.current).toBe(7);
		expect(value.error).not.toBeNull();
	});

	// A page sets the value aside on a failure (a quote Balancer can't lend, a
	// preview that couldn't be confirmed): it has to stay aside while the
	// reload that may clear it runs, or the page's submit turns on meanwhile
	it('keeps saying the last read failed, and why, until a reload of the same inputs settles', async () => {
		const failure = new Error('rpc down');
		const reload = deferred<number>();
		const reads = [() => Promise.resolve(7), () => Promise.reject(failure), () => reload.promise];
		const { value } = create(() => () => reads.shift()!());
		await settle();
		value.refresh();
		flushSync();
		await settle();
		expect(value.error).not.toBeNull();

		value.refresh();
		flushSync();
		expect(value.loading).toBe(true);
		expect(value.error).toBe(failure);
		expect(value.current).toBe(7);

		reload.resolve(8);
		await settle();
		expect(value.error).toBe(null);
		expect(value.current).toBe(8);
	});

	it('forgets a failure at once when the inputs change', async () => {
		const { value, set } = create(
			(n) => () => (n === 1 ? Promise.reject(new Error('rpc down')) : new Promise<number>(() => {}))
		);
		await settle();
		expect(value.error).not.toBeNull();

		set(2);
		expect(value.loading).toBe(true);
		expect(value.error).toBe(null);
	});

	it('drops a response that lands after it was destroyed', async () => {
		const pending = deferred<number>();
		const { value } = create(() => () => pending.promise);
		destroy?.();
		destroy = undefined;

		pending.resolve(1);
		await settle();
		expect(value.current).toBeNull();
	});

	it('holds the object the read returned, not a copy', async () => {
		const held = { troves: [{ id: 1n }] };
		const { value } = create(() => () => Promise.resolve(held));
		await settle();
		expect(value.current).toBe(held);
	});

	describe('refreshes and input changes', () => {
		// A transaction's refresh and a form cleared by its onSuccess land in one task
		it('counts an input change as one when a refresh comes in the same flush', async () => {
			const { value, input } = create(
				(n) => () => (n === 1 ? Promise.resolve('for 1') : Promise.reject(new Error('rpc down')))
			);
			await settle();
			expect(value.current).toBe('for 1');

			input.value = 2;
			value.refresh();
			flushSync();
			expect(value.current).toBeNull();
			await settle();
			expect(value.error).not.toBeNull();
			expect(value.current).toBeNull();
		});

		it('reads only the new inputs on a refresh in the flush that changes them', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n));
			const { value, input } = create((n) => () => read(n));
			await settle();

			input.value = 2;
			value.refresh();
			flushSync();
			await settle();
			expect(read.mock.calls).toEqual([[1], [2]]);
			expect(value.current).toBe(2);
		});

		it("with keepWhileLoading, drops the old inputs' value once the new inputs' reads have failed", async () => {
			const reads: ReturnType<typeof deferred<number>>[] = [];
			const { value, set } = create(
				(n) => () => {
					if (n === 1) return Promise.resolve(1);
					const read = deferred<number>();
					reads.push(read);
					return read.promise;
				},
				{ keepWhileLoading: true }
			);
			await settle();

			set(2);
			value.refresh();
			flushSync();
			expect(value.current).toBe(1);
			await settle();
			// The refresh joined the read for the new inputs
			expect(reads).toHaveLength(1);
			reads[0]!.reject(new Error('rpc down'));
			await settle();

			expect(value.error).not.toBeNull();
			expect(value.current).toBeNull();
		});

		// A poll faster than its read started one more at every tick, piling
		// reads onto an RPC that was already slow
		it('joins the read running: a refresh starts no other, and that one lands', async () => {
			vi.useFakeTimers();
			let started = 0;
			const { value } = create(() => () => {
				const n = ++started;
				return new Promise<number>((resolve) => setTimeout(() => resolve(n), 1000));
			});
			for (let i = 0; i < 5; i++) {
				await vi.advanceTimersByTimeAsync(800);
				value.refresh();
				flushSync();
			}
			// Started at 0, 1600 and 3200 ms; the refreshes at 800, 2400 and 4000 joined
			expect(started).toBe(3);
			expect(value.current).toBe(2);
			expect(value.loading).toBe(true);

			await vi.advanceTimersByTimeAsync(1000);
			expect(value.current).toBe(3);
			expect(value.loading).toBe(false);
		});

		// A transaction landed while it ran: what it brings is from before
		it('replaces a read that began before a transaction landed, and drops what it brings', async () => {
			const older = deferred<number>();
			const newer = deferred<number>();
			const reads = [Promise.resolve(0), older.promise, newer.promise];
			const { value } = create(() => () => reads.shift()!);
			await settle();
			value.refresh();
			flushSync();

			await invalidate([]);
			value.refresh();
			flushSync();
			older.resolve(1);
			await settle();
			expect(value.current).toBe(0);
			expect(value.loading).toBe(true);

			newer.resolve(2);
			await settle();
			expect(value.current).toBe(2);
			expect(value.loading).toBe(false);
		});

		it('leaves the failure of a read it replaced to the new read', async () => {
			const older = deferred<number>();
			const newer = deferred<number>();
			const reads = [Promise.resolve(0), older.promise, newer.promise];
			const { value } = create(() => () => reads.shift()!);
			await settle();
			value.refresh();
			flushSync();
			await invalidate([]);
			value.refresh();
			flushSync();

			older.reject(new Error('rpc down'));
			await settle();
			expect(value.error).toBeNull();
			expect(value.loading).toBe(true);

			newer.resolve(2);
			await settle();
			expect(value.current).toBe(2);
			expect(value.error).toBeNull();
			expect(value.loading).toBe(false);
		});
	});

	// A failed read that nothing polls and no page offers to retry would stay
	// failed until the inputs change: a disabled Deposit with no reason given
	describe('after a failure', () => {
		const rpcDown = () => Promise.reject(new Error('rpc down'));
		const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
		let hidden = false;

		beforeEach(() => {
			vi.useFakeTimers();
			hidden = false;
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
		});

		afterEach(() => {
			Reflect.deleteProperty(document, 'hidden');
		});

		it('reads again after 5 s, and that value lands', async () => {
			const read = vi.fn(rpcDown).mockRejectedValueOnce(new Error('rpc down'));
			read.mockResolvedValueOnce(7 as never);
			const { value } = create(() => read);
			await tick(0);
			expect(value.error).not.toBeNull();

			await tick(4_999);
			expect(read).toHaveBeenCalledTimes(1);
			await tick(1);
			expect(read).toHaveBeenCalledTimes(2);
			expect(value.current).toBe(7);
			expect(value.error).toBeNull();
		});

		it('waits longer after each failure: 5, 15 and 45 s, then every 60 s', async () => {
			const read = vi.fn(rpcDown);
			create(() => read);
			await tick(0);

			const steps: [number, number][] = [
				[4_999, 1],
				[1, 2],
				[14_999, 2],
				[1, 3],
				[44_999, 3],
				[1, 4],
				[59_999, 4],
				[1, 5],
				[60_000, 6]
			];
			for (const [ms, calls] of steps) {
				await tick(ms);
				expect(read).toHaveBeenCalledTimes(calls);
			}
		});

		it('stops once a read lands', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			create(() => read);
			await tick(0);
			await tick(5_000);
			expect(read).toHaveBeenCalledTimes(2);

			await tick(10 * 60_000);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('drops the retry when the inputs change, and starts again from 5 s for the new ones', async () => {
			const read = vi.fn((_input: number) => rpcDown());
			const { set } = create((n) => () => read(n));
			await tick(4_000);

			set(2);
			await tick(1_000);
			expect(read.mock.calls).toEqual([[1], [2]]);
			await tick(4_000);
			expect(read.mock.calls).toEqual([[1], [2], [2]]);
		});

		// The loan on its page is a new object once a block: the same key, a
		// new source result, between the failure and its retry
		it('reads again when the source ran again with the same key meanwhile', async () => {
			const read = vi.fn(rpcDown).mockRejectedValueOnce(new Error('rpc down'));
			read.mockResolvedValueOnce(7 as never);
			const { value, set } = create((n) => ({ key: ['test', 'same key', n % 2], read }));
			await tick(0);
			expect(value.error).not.toBeNull();

			set(3);
			await tick(5_000);
			expect(read).toHaveBeenCalledTimes(2);
			expect(value.current).toBe(7);
		});

		it('waits for a hidden tab to show again', async () => {
			const read = vi.fn(rpcDown);
			create(() => read);
			await tick(0);

			hidden = true;
			await tick(60_000);
			expect(read).toHaveBeenCalledTimes(1);

			hidden = false;
			document.dispatchEvent(new Event('visibilitychange'));
			await tick(0);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads nothing more, and leaves no timer, once its owner is gone', async () => {
			const read = vi.fn(rpcDown);
			create(() => read);
			await tick(0);
			destroy?.();
			destroy = undefined;

			expect(vi.getTimerCount()).toBe(0);
			await tick(10 * 60_000);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('leaves no timer once its owner is gone, for a value that is kept unshown too', async () => {
			create(() => rpcDown, { forgetUnshown: false });
			await tick(0);
			expect(vi.getTimerCount()).toBe(1);

			destroy?.();
			destroy = undefined;

			expect(vi.getTimerCount()).toBe(0);
		});

		it('drops the retry when a refresh lands first', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value } = create(() => read);
			await tick(1_000);

			value.refresh();
			flushSync();
			await tick(0);
			expect(value.current).toBe(1);
			await tick(10 * 60_000);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('drops the retry for the old inputs while the new ones still read', async () => {
			const read = vi
				.fn((_input: number) => rpcDown())
				.mockReturnValueOnce(Promise.reject(new Error('rpc down')));
			read.mockReturnValueOnce(new Promise(() => {}));
			const { set } = create((n) => () => read(n));
			await tick(4_000);

			set(2);
			await tick(60_000);
			expect(read.mock.calls).toEqual([[1], [2]]);
		});

		it('logs a run of failures once, and a new run again', async () => {
			const read = vi
				.fn(rpcDown)
				.mockRejectedValueOnce(new Error('rpc down'))
				.mockRejectedValueOnce(new Error('rpc down'))
				.mockResolvedValueOnce(1 as never);
			const { value } = create(() => read);
			await tick(0);
			await tick(5_000);
			await tick(15_000);
			expect(value.current).toBe(1);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			value.refresh();
			flushSync();
			await tick(0);
			expect(value.error).not.toBeNull();
			expect(errorSpy).toHaveBeenCalledTimes(2);
		});
	});

	describe('invalidatedBy', () => {
		it('reads again, keeping the value until the new one lands, when its kind of data changes', async () => {
			let n = 0;
			const second = deferred<number>();
			const { value } = create(() => () => (++n === 1 ? Promise.resolve(1) : second.promise), {
				invalidatedBy: 'balances'
			});
			await settle();
			expect(value.current).toBe(1);

			const done = invalidate(['balances']);
			flushSync();
			expect(value.current).toBe(1);
			expect(value.loading).toBe(true);
			second.resolve(2);
			await done;
			await settle();

			expect(value.current).toBe(2);
		});

		it('takes a list of kinds', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(() => read, { invalidatedBy: ['balances', 'loans'] });
			await settle();

			await invalidate(['loans']);
			flushSync();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('leaves it alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(() => read, { invalidatedBy: 'balances' });
			await settle();

			await invalidate(['earn']);
			flushSync();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads nothing when there is nothing to read for', async () => {
			const read = vi.fn();
			create(() => null, { invalidatedBy: 'balances' });

			await invalidate(['balances']);
			flushSync();

			expect(read).not.toHaveBeenCalled();
		});

		it('is not asked again once its owner is gone', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(() => read, { invalidatedBy: 'balances' });
			await settle();
			const refresh = vi.spyOn(value, 'refresh');
			destroy?.();
			destroy = undefined;

			await invalidate(['balances']);
			flushSync();

			// Not asked, and not kept in the registry either
			expect(refresh).not.toHaveBeenCalled();
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('without the option, is not asked at all', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(() => read);
			await settle();

			await invalidate(['balances']);
			flushSync();

			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	// A step built from the value reverted in its simulation (txContext)
	describe('quoteBound', () => {
		it('drops the value at once when the quotes are invalidated, and reads it again', async () => {
			let n = 0;
			const fresh = deferred<number>();
			const { value } = create(() => () => (++n === 1 ? Promise.resolve(1) : fresh.promise), {
				quoteBound: true
			});
			await settle();
			expect(value.current).toBe(1);

			await invalidate(['quotes']);
			flushSync();
			expect(value.current).toBeNull();
			expect(value.updatedAt).toBeNull();
			expect(value.loading).toBe(true);

			fresh.resolve(2);
			await settle();
			expect(value.current).toBe(2);
		});

		it('leaves the value alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(() => read, { quoteBound: true });
			await settle();

			await invalidate(['balances']);
			flushSync();

			expect(value.current).toBe(1);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('without the option, keeps the value through the quotes being invalidated', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(() => read);
			await settle();

			await invalidate(['quotes']);
			flushSync();

			expect(value.current).toBe(1);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('drops the value kept from the previous inputs too', async () => {
			const next = deferred<number>();
			const { value, set } = create((n) => () => (n === 1 ? Promise.resolve(1) : next.promise), {
				quoteBound: true,
				keepWhileLoading: true
			});
			await settle();
			set(2);
			expect(value.current).toBe(1);

			await invalidate(['quotes']);
			flushSync();

			expect(value.current).toBeNull();
		});

		it('reads once typing stops, not before, when it is waiting for that', async () => {
			vi.useFakeTimers();
			const read = vi.fn(() => Promise.resolve(1));
			const { value, set } = create(() => read, { quoteBound: true, debounce: true });
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			set(2);

			await invalidate(['quotes']);
			flushSync();
			expect(read).toHaveBeenCalledTimes(1);
			expect(value.loading).toBe(true);

			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is not asked again once its owner is gone', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(() => read, { quoteBound: true });
			await settle();
			destroy?.();
			destroy = undefined;

			await invalidate(['quotes']);
			flushSync();

			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	// A source that names its inputs as a key
	describe('keyed', () => {
		let keys = 0;
		let key: number;
		beforeEach(() => {
			key = keys++;
		});

		// The loan on its page is rebuilt at every read: the same trove, new objects
		it('reads nothing again when the source runs again with the same key', async () => {
			const read = vi.fn(() => Promise.resolve(7));
			const { value, set } = create((n) => ({ key: ['test', key, n % 2], read }));
			await settle();
			expect(value.current).toBe(7);

			set(3);
			await settle();
			expect(read).toHaveBeenCalledTimes(1);
			expect(value.current).toBe(7);

			set(4);
			await settle();
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('shares one read, and its value, between queries with the same key', async () => {
			const pending = deferred<number>();
			const read = vi.fn(() => pending.promise);
			let first!: Web3Resource<number>;
			let second!: Web3Resource<number>;
			destroy = $effect.root(() => {
				first = new Web3Resource({
					label: 'a',
					source: () => ({ key: ['test', key], read })
				});
				second = new Web3Resource({
					label: 'b',
					source: () => ({ key: ['test', key], read })
				});
			});
			flushSync();
			expect(second.loading).toBe(true);

			pending.resolve(5);
			await settle();
			expect(read).toHaveBeenCalledTimes(1);
			expect(first.current).toBe(5);
			expect(second.current).toBe(5);
		});

		it('shows the value of a key it comes back to at once, and reads it again', async () => {
			let answer = 1;
			const read = vi.fn(() => Promise.resolve(answer));
			const { value, set } = create((n) => ({ key: ['test', key, n], read }), {
				forgetUnshown: false
			});
			await settle();
			set(2);
			await settle();

			answer = 3;
			set(1);
			expect(value.current).toBe(1);
			expect(value.loading).toBe(true);
			await settle();
			expect(value.current).toBe(3);
		});

		// The account page's loans read the figures again from the listing they hold
		it("hands a read what its key last held: null at first, then its own value, never another key's", async () => {
			const given: (number | null)[] = [];
			let answer = 10;
			const read = (previous: number | null) => {
				given.push(previous);
				return Promise.resolve(answer++);
			};
			const { value, set } = create((n) => ({ key: ['test', key, n], read }), {
				forgetUnshown: false,
				keepWhileLoading: true
			});
			await settle();
			value.refresh();
			await settle();

			// Shown while the new key loads, and still not that key's
			set(2);
			expect(value.current).toBe(11);
			await settle();
			set(1);
			await settle();

			expect(given).toEqual([null, 10, null, 11]);
		});

		it('keeps waiting for typing to stop when the source runs again with the same key', async () => {
			vi.useFakeTimers();
			const read = vi.fn(() => Promise.resolve(1));
			const { set } = create((n) => ({ key: ['test', key, n % 2], read }), {
				debounce: true
			});
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
			set(3);
			await vi.advanceTimersByTimeAsync(1);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads on a refresh that comes in the same flush as a run with the same key', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value, input } = create((n) => ({ key: ['test', key, n % 2], read }));
			await settle();

			input.value = 3;
			value.refresh();
			flushSync();
			await settle();
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('lets a read it left land for its key, so a visit back shows it at once', async () => {
			const left = deferred<number>();
			const read = vi.fn((n: number) => (n === 1 ? left.promise : Promise.resolve(n)));
			const { value, set } = create((n) => ({ key: ['test', key, n], read: () => read(n) }), {
				forgetUnshown: false
			});
			set(2);
			left.resolve(1);
			await settle();

			set(1);
			expect(value.current).toBe(1);
		});

		// What it asked for is no longer shown: sending the rest of it is waste,
		// and its stopping is no failure
		it('aborts a read it left that takes its signal, and does not count it as failed', async () => {
			const signals: AbortSignal[] = [];
			const { set } = create(
				(n) => ({
					key: ['test', key, n],
					read: (_previous, { signal }) => {
						signals.push(signal);
						return new Promise<number>((_resolve, reject) =>
							signal.addEventListener('abort', () => reject(signal.reason))
						);
					}
				}),
				{ forgetUnshown: false }
			);
			set(2);
			await settle();

			expect(signals[0]!.aborted).toBe(true);
			expect(signals[1]!.aborted).toBe(false);
			expect(errorSpy).not.toHaveBeenCalled();
		});

		// The refresh cancelled the read from before the transaction, and the
		// source ran again (same key) before the cancel settled: it gave up, so
		// nothing read what the transaction changed
		it('reads after a transaction when the source runs again with the same key meanwhile', async () => {
			const older = deferred<number>();
			const reads = [older.promise, Promise.resolve(2)];
			const read = vi.fn(() => reads.shift()!);
			const { value, set } = create((n) => ({ key: ['test', key, n % 2], read }), {
				invalidatedBy: 'balances'
			});

			void invalidate(['balances']);
			set(3);
			await settle();

			expect(read).toHaveBeenCalledTimes(2);
			expect(value.current).toBe(2);
		});
	});
});
