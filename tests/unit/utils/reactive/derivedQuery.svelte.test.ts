import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import {
	derivedQuery,
	type DerivedLoad,
	type DerivedQueryOptions,
	type Web3Query
} from '#lib/utils/reactive/web3Query.svelte.js';
import { invalidate } from '#lib/utils/reactive/invalidation.js';
import { INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

// A load that the test settles by hand, to control the order responses land in.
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

describe('derivedQuery', () => {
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

	let resources = 0;

	// The input is a $state the source reads, so changing it re-runs the effect.
	// A bare load is keyed by the input, and forgotten once another is shown
	function create<T>(
		source: (input: number) => (() => Promise<T>) | DerivedLoad<T> | null,
		options: Partial<DerivedQueryOptions> = {},
		initial = 1
	) {
		const input = $state({ value: initial });
		const resource = resources++;
		let value!: Web3Query<T>;
		destroy = $effect.root(() => {
			value = derivedQuery(
				() => {
					const n = input.value;
					const load = source(n);
					return typeof load === 'function' ? { key: ['test', resource, n], read: load } : load;
				},
				{ label: 'load test value', forgetUnshown: true, ...options }
			);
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

	it('loads the value for the current inputs', async () => {
		const { value } = create((n) => () => Promise.resolve(n * 10));
		expect(value.loading).toBe(true);
		await settle();
		expect(value.current).toBe(10);
		expect(value.loading).toBe(false);
		expect(value.failed).toBe(false);
	});

	it('is null and loads nothing when the source returns null', async () => {
		const load = vi.fn();
		const { value, set } = create((n) => (n > 0 ? load : null), {}, 0);
		await settle();
		expect(value.current).toBeNull();
		expect(value.loading).toBe(false);
		expect(load).not.toHaveBeenCalled();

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

	it('keeps the old value while new inputs load when keepWhileLoading is set', async () => {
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

	it('reads once, when typing stops, for a refresh while it waits', async () => {
		vi.useFakeTimers();
		const load = vi.fn(() => Promise.resolve(1));
		const { value } = create(() => load, { debounce: true });

		value.refresh();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(load).toHaveBeenCalledTimes(1);
	});

	it('stops waiting, and loads nothing, when there is nothing to load for', async () => {
		vi.useFakeTimers();
		const load = vi.fn(() => Promise.resolve(1));
		const { value, set } = create((n) => (n === 1 ? load : null), { debounce: true });
		expect(value.loading).toBe(true);

		set(2);
		expect(value.loading).toBe(false);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(load).not.toHaveBeenCalled();
	});

	it('debounces: rapid input changes make one load, for the last inputs', async () => {
		vi.useFakeTimers();
		const load = vi.fn((n: number) => Promise.resolve(n));
		const { value, set } = create((n) => () => load(n), { debounce: true });

		set(2);
		set(3);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
		expect(load).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1);
		expect(load).toHaveBeenCalledTimes(1);
		expect(load).toHaveBeenCalledWith(3);
		expect(value.current).toBe(3);
	});

	it('logs a failed load, clears the value and flags it', async () => {
		const { value, set } = create(
			(n) => () => (n === 1 ? Promise.resolve(1) : Promise.reject(new Error('rpc down')))
		);
		await settle();

		set(2);
		await settle();
		expect(value.current).toBeNull();
		expect(value.failed).toBe(true);
		expect(value.loading).toBe(false);
		expect(errorSpy).toHaveBeenCalledWith('Failed to load test value:', expect.any(Error));
	});

	// The leverage quote reports a size the exchange can't fill differently
	// from the RPC being down, and needs the error to tell them apart
	it('keeps the error of a failed load until the next load starts', async () => {
		const rpcDown = new Error('rpc down');
		const { value, set } = create((n) =>
			n === 2 ? () => Promise.reject(rpcDown) : () => Promise.resolve(n)
		);
		await settle();
		expect(value.lastFailure).toBeNull();

		set(2);
		await settle();
		expect(value.lastFailure).toBe(rpcDown);

		set(3);
		expect(value.lastFailure).toBeNull();
		await settle();
		expect(value.current).toBe(3);
	});

	it('treats a load that throws synchronously as a failure', async () => {
		const { value } = create(() => () => {
			throw new Error('bad input');
		});
		await settle();
		expect(value.failed).toBe(true);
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
		expect(value.failed).toBe(true);
	});

	// A page sets the value aside on a failure (a quote Balancer can't lend, a
	// preview that couldn't be confirmed): it has to stay aside while the
	// reload that may clear it runs, or the page's submit turns on meanwhile
	it('keeps saying the last load failed, and why, until a reload of the same inputs settles', async () => {
		const failure = new Error('rpc down');
		const reload = deferred<number>();
		const loads = [() => Promise.resolve(7), () => Promise.reject(failure), () => reload.promise];
		const { value } = create(() => () => loads.shift()!());
		await settle();
		value.refresh();
		flushSync();
		await settle();
		expect(value.failed).toBe(true);

		value.refresh();
		flushSync();
		expect(value.loading).toBe(true);
		expect(value.failed).toBe(true);
		expect(value.lastFailure).toBe(failure);
		expect(value.current).toBe(7);

		reload.resolve(8);
		await settle();
		expect(value.failed).toBe(false);
		expect(value.lastFailure).toBe(null);
		expect(value.current).toBe(8);
	});

	it('forgets a failure at once when the inputs change', async () => {
		const { value, set } = create(
			(n) => () => (n === 1 ? Promise.reject(new Error('rpc down')) : new Promise<number>(() => {}))
		);
		await settle();
		expect(value.failed).toBe(true);

		set(2);
		expect(value.loading).toBe(true);
		expect(value.failed).toBe(false);
		expect(value.lastFailure).toBe(null);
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

	it('holds the object the load returned, not a copy', async () => {
		const loaded = { troves: [{ id: 1n }] };
		const { value } = create(() => () => Promise.resolve(loaded));
		await settle();
		expect(value.current).toBe(loaded);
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
			expect(value.failed).toBe(true);
			expect(value.current).toBeNull();
		});

		it('reads only the new inputs on a refresh in the flush that changes them', async () => {
			const load = vi.fn((n: number) => Promise.resolve(n));
			const { value, input } = create((n) => () => load(n));
			await settle();

			input.value = 2;
			value.refresh();
			flushSync();
			await settle();
			expect(load.mock.calls).toEqual([[1], [2]]);
			expect(value.current).toBe(2);
		});

		it("with keepWhileLoading, drops the old inputs' value once the new inputs' loads have failed", async () => {
			const loads: ReturnType<typeof deferred<number>>[] = [];
			const { value, set } = create(
				(n) => () => {
					if (n === 1) return Promise.resolve(1);
					const load = deferred<number>();
					loads.push(load);
					return load.promise;
				},
				{ keepWhileLoading: true }
			);
			await settle();

			set(2);
			value.refresh();
			flushSync();
			expect(value.current).toBe(1);
			await settle();
			// The refresh joined the load for the new inputs
			expect(loads).toHaveLength(1);
			loads[0]!.reject(new Error('rpc down'));
			await settle();

			expect(value.failed).toBe(true);
			expect(value.current).toBeNull();
		});

		// A poll faster than its load started one more at every tick, piling
		// reads onto an RPC that was already slow
		it('joins the load running: a refresh starts no other, and that one lands', async () => {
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
		it('replaces a load that began before a transaction landed, and drops what it brings', async () => {
			const older = deferred<number>();
			const newer = deferred<number>();
			const loads = [Promise.resolve(0), older.promise, newer.promise];
			const { value } = create(() => () => loads.shift()!);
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

		it('leaves the failure of a load it replaced to the new load', async () => {
			const older = deferred<number>();
			const newer = deferred<number>();
			const loads = [Promise.resolve(0), older.promise, newer.promise];
			const { value } = create(() => () => loads.shift()!);
			await settle();
			value.refresh();
			flushSync();
			await invalidate([]);
			value.refresh();
			flushSync();

			older.reject(new Error('rpc down'));
			await settle();
			expect(value.failed).toBe(false);
			expect(value.loading).toBe(true);

			newer.resolve(2);
			await settle();
			expect(value.current).toBe(2);
			expect(value.failed).toBe(false);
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

		it('loads again after 5 s, and that value lands', async () => {
			const load = vi.fn(rpcDown).mockRejectedValueOnce(new Error('rpc down'));
			load.mockResolvedValueOnce(7 as never);
			const { value } = create(() => load);
			await tick(0);
			expect(value.failed).toBe(true);

			await tick(4_999);
			expect(load).toHaveBeenCalledTimes(1);
			await tick(1);
			expect(load).toHaveBeenCalledTimes(2);
			expect(value.current).toBe(7);
			expect(value.failed).toBe(false);
		});

		it('waits longer after each failure: 5, 15 and 45 s, then every 60 s', async () => {
			const load = vi.fn(rpcDown);
			create(() => load);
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
				expect(load).toHaveBeenCalledTimes(calls);
			}
		});

		it('stops once a load lands', async () => {
			const load = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			create(() => load);
			await tick(0);
			await tick(5_000);
			expect(load).toHaveBeenCalledTimes(2);

			await tick(10 * 60_000);
			expect(load).toHaveBeenCalledTimes(2);
		});

		it('drops the retry when the inputs change, and starts again from 5 s for the new ones', async () => {
			const load = vi.fn((_input: number) => rpcDown());
			const { set } = create((n) => () => load(n));
			await tick(4_000);

			set(2);
			await tick(1_000);
			expect(load.mock.calls).toEqual([[1], [2]]);
			await tick(4_000);
			expect(load.mock.calls).toEqual([[1], [2], [2]]);
		});

		it('waits for a hidden tab to show again', async () => {
			const load = vi.fn(rpcDown);
			create(() => load);
			await tick(0);

			hidden = true;
			await tick(60_000);
			expect(load).toHaveBeenCalledTimes(1);

			hidden = false;
			document.dispatchEvent(new Event('visibilitychange'));
			await tick(0);
			expect(load).toHaveBeenCalledTimes(2);
		});

		it('loads nothing more, and leaves no timer, once its owner is gone', async () => {
			const load = vi.fn(rpcDown);
			create(() => load);
			await tick(0);
			destroy?.();
			destroy = undefined;

			expect(vi.getTimerCount()).toBe(0);
			await tick(10 * 60_000);
			expect(load).toHaveBeenCalledTimes(1);
		});

		it('drops the retry when a refresh lands first', async () => {
			const load = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value } = create(() => load);
			await tick(1_000);

			value.refresh();
			flushSync();
			await tick(0);
			expect(value.current).toBe(1);
			await tick(10 * 60_000);
			expect(load).toHaveBeenCalledTimes(2);
		});

		it('drops the retry for the old inputs while the new ones still load', async () => {
			const load = vi
				.fn((_input: number) => rpcDown())
				.mockReturnValueOnce(Promise.reject(new Error('rpc down')));
			load.mockReturnValueOnce(new Promise(() => {}));
			const { set } = create((n) => () => load(n));
			await tick(4_000);

			set(2);
			await tick(60_000);
			expect(load.mock.calls).toEqual([[1], [2]]);
		});

		it('logs a run of failures once, and a new run again', async () => {
			const load = vi
				.fn(rpcDown)
				.mockRejectedValueOnce(new Error('rpc down'))
				.mockRejectedValueOnce(new Error('rpc down'))
				.mockResolvedValueOnce(1 as never);
			const { value } = create(() => load);
			await tick(0);
			await tick(5_000);
			await tick(15_000);
			expect(value.current).toBe(1);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			value.refresh();
			flushSync();
			await tick(0);
			expect(value.failed).toBe(true);
			expect(errorSpy).toHaveBeenCalledTimes(2);
		});
	});

	describe('invalidatedBy', () => {
		it('loads again, keeping the value until the new one lands, when its kind of data changes', async () => {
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
			const load = vi.fn(() => Promise.resolve(1));
			create(() => load, { invalidatedBy: ['balances', 'loans'] });
			await settle();

			await invalidate(['loans']);
			flushSync();

			expect(load).toHaveBeenCalledTimes(2);
		});

		it('leaves it alone when another kind of data changes', async () => {
			const load = vi.fn(() => Promise.resolve(1));
			create(() => load, { invalidatedBy: 'balances' });
			await settle();

			await invalidate(['earn']);
			flushSync();

			expect(load).toHaveBeenCalledTimes(1);
		});

		it('loads nothing when there is nothing to load for', async () => {
			const load = vi.fn();
			create(() => null, { invalidatedBy: 'balances' });

			await invalidate(['balances']);
			flushSync();

			expect(load).not.toHaveBeenCalled();
		});

		it('is not asked again once its owner is gone', async () => {
			const load = vi.fn(() => Promise.resolve(1));
			const { value } = create(() => load, { invalidatedBy: 'balances' });
			await settle();
			const refresh = vi.spyOn(value, 'refresh');
			destroy?.();
			destroy = undefined;

			await invalidate(['balances']);
			flushSync();

			// Not asked, and not kept in the registry either
			expect(refresh).not.toHaveBeenCalled();
			expect(load).toHaveBeenCalledTimes(1);
		});

		it('without the option, is not asked at all', async () => {
			const load = vi.fn(() => Promise.resolve(1));
			create(() => load);
			await settle();

			await invalidate(['balances']);
			flushSync();

			expect(load).toHaveBeenCalledTimes(1);
		});
	});

	// SPIKE: a source that names its inputs as a key
	describe('keyed', () => {
		let keys = 0;
		let key: number;
		beforeEach(() => {
			key = keys++;
		});

		// The loan on its page is rebuilt at every read: the same trove, new objects
		it('reads nothing again when the source runs again with the same key', async () => {
			const load = vi.fn(() => Promise.resolve(7));
			const { value, set } = create((n) => ({ key: ['test', key, n % 2], read: load }));
			await settle();
			expect(value.current).toBe(7);

			set(3);
			await settle();
			expect(load).toHaveBeenCalledTimes(1);
			expect(value.current).toBe(7);

			set(4);
			await settle();
			expect(load).toHaveBeenCalledTimes(2);
		});

		it('shares one read, and its value, between resources with the same key', async () => {
			const pending = deferred<number>();
			const load = vi.fn(() => pending.promise);
			let first!: Web3Query<number>;
			let second!: Web3Query<number>;
			destroy = $effect.root(() => {
				first = derivedQuery(() => ({ key: ['test', key], read: load }), { label: 'a' });
				second = derivedQuery(() => ({ key: ['test', key], read: load }), { label: 'b' });
			});
			flushSync();
			expect(second.loading).toBe(true);

			pending.resolve(5);
			await settle();
			expect(load).toHaveBeenCalledTimes(1);
			expect(first.current).toBe(5);
			expect(second.current).toBe(5);
		});

		it('shows the value of a key it comes back to at once, and reads it again', async () => {
			let answer = 1;
			const load = vi.fn(() => Promise.resolve(answer));
			const { value, set } = create((n) => ({ key: ['test', key, n], read: load }), {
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

		it('keeps waiting for typing to stop when the source runs again with the same key', async () => {
			vi.useFakeTimers();
			const load = vi.fn(() => Promise.resolve(1));
			const { set } = create((n) => ({ key: ['test', key, n % 2], read: load }), {
				debounce: true
			});
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
			set(3);
			await vi.advanceTimersByTimeAsync(1);
			expect(load).toHaveBeenCalledTimes(1);
		});

		it('reads on a refresh that comes in the same flush as a run with the same key', async () => {
			const load = vi.fn(() => Promise.resolve(1));
			const { value, input } = create((n) => ({ key: ['test', key, n % 2], read: load }));
			await settle();

			input.value = 3;
			value.refresh();
			flushSync();
			await settle();
			expect(load).toHaveBeenCalledTimes(2);
		});
	});
});
