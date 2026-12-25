import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { flushSync, untrack } from 'svelte';
import { drop, invalidate, Web3Value } from '#lib/web3state/index.js';
import type { ReaderContext } from '#lib/web3state/index.js';
import type { Web3ValueOptions } from '#lib/web3state/web3Value.svelte.js';
import { config, blockTimeOf } from '#lib/web3state/config.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';

// The timings the layer was told (tests/setup.ts)
const BLOCK_TIME_MS = blockTimeOf(1);
const { debounceMs: INPUT_DEBOUNCE_MS } = config;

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

describe("a Web3Value read for a component's inputs", () => {
	let destroy: (() => void) | undefined;
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	// Its owner goes, as a component does; the last effect's leaving is
	// counted a microtask later
	async function gone() {
		destroy?.();
		destroy = undefined;
		await Promise.resolve();
	}

	afterEach(async () => {
		await gone();
		emptyCache();
		errorSpy.mockRestore();
		vi.useRealTimers();
	});

	// Read by nothing but the test: with no period, and after no transaction
	const alone = { every: Infinity, invalidatedBy: [] } as const;

	// The input is a $state `of` reads, so changing it re-runs the effect.
	// `readFor` says how the input is read, or null for nothing to read. The
	// value is made from a reader of its own and kept under the input (or what
	// `named` makes of it), and forgotten once another is shown
	function create<T>(
		readFor: (
			input: number
		) => ((previous: T | null, context: ReaderContext<T>) => Promise<T>) | null,
		options: Partial<Web3ValueOptions<T>> = {},
		initial = 1,
		named: (input: number) => number = (n) => n
	) {
		const input = $state({ value: initial });
		let value!: Web3Value<T>;
		destroy = $effect.root(() => {
			value = new Web3Value<T>({
				label: 'read test value',
				forgetUnshown: true,
				...alone,
				...options,
				// The input as it is when the read begins
				readWith: (context: ReaderContext<T>) =>
					readFor(untrack(() => input.value))!(context.previous, context),
				of: () => (readFor(input.value) === null ? null : [named(input.value)])
			});
			$effect(() => void value.current);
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

	// An amount field starts empty
	it('reads once its `of` returns something, having returned nothing at first', async () => {
		const read = vi.fn(() => Promise.resolve(7));
		const { value, set } = create((n) => (n > 0 ? read : null), { debounce: true }, 0);
		await settle();
		expect(read).not.toHaveBeenCalled();

		set(5);
		await new Promise((resolve) => setTimeout(resolve, INPUT_DEBOUNCE_MS + 20));

		expect(value.current).toBe(7);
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

		expect(value.reading).toBe(true);
		expect(value.loading).toBe(false);
		expect(value.current).toBeNull();
	});

	// The fee beside an amount: a $derived of the form reads the amount and the
	// fee in one turn, before any effect has run
	it('keeps the old value in the same turn as the inputs change, before effects run', async () => {
		const pending = deferred<number>();
		const { value, input } = create((n) => () => (n === 1 ? Promise.resolve(1) : pending.promise), {
			keepWhileLoading: true
		});
		await settle();

		input.value = 2;

		expect(value.current).toBe(1);
	});

	// The value is forgotten as its key is left, by an effect of the value's
	// own, and Svelte runs the effects that follow a key in no order a reader
	// can count on: here the value's runs before the reader's. What the next
	// key keeps is worked out before the one before is emptied
	it('keeps the old value for an effect that reads it after the key before was left', async () => {
		const pending = deferred<number>();
		const input = $state({ value: 1 });
		let value!: Web3Value<number>;
		destroy = $effect.root(() => {
			value = new Web3Value({
				label: 'read test value',
				keepWhileLoading: true,
				forgetUnshown: true,
				read: (n: number) => (n === 1 ? Promise.resolve(1) : pending.promise),
				of: () => [input.value],
				...alone
			});
		});
		// Shown first by what reads its failure, as an alert does
		const stopFirst = $effect.root(() => {
			$effect(() => void value.error);
		});
		flushSync();
		await settle();
		let seen: (number | null)[] = [];
		const stopSecond = $effect.root(() => {
			$effect(() => void seen.push(value.current));
		});
		flushSync();
		seen = [];

		input.value = 2;
		flushSync();
		stopFirst();
		stopSecond();

		expect(seen).toEqual([1]);
	});

	it('waits for typing to stop from the turn the inputs change, before effects run', async () => {
		vi.useFakeTimers();
		const { value, input } = create(() => () => Promise.resolve(1), { debounce: true });
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(value.loading).toBe(false);

		input.value = 2;

		expect(value.loading).toBe(true);
	});

	it('reads once, when typing stops, for a transaction that lands while it waits', async () => {
		vi.useFakeTimers();
		const read = vi.fn(() => Promise.resolve(1));
		create(() => read, { debounce: true, invalidatedBy: 'balances' });

		await invalidate(['balances']);
		expect(read).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(read).toHaveBeenCalledTimes(1);
	});

	// A model's value outlives the part of the page that showed it
	it('reads nothing when what showed it is gone before typing stops', async () => {
		vi.useFakeTimers();
		const read = vi.fn(() => Promise.resolve(1));
		const value = new Web3Value({
			label: 'read test value',
			debounce: true,
			read,
			of: () => [],
			...alone
		});
		destroy = $effect.root(() => {
			$effect(() => void value.current);
		});
		flushSync();

		await gone();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

		expect(read).not.toHaveBeenCalled();
		expect(value.reading).toBe(false);
	});

	it('neither waits nor reads for a key it comes back to within its period', async () => {
		vi.useFakeTimers();
		const read = vi.fn((n: number) => Promise.resolve(n));
		const { value, set } = create((n) => () => read(n), {
			debounce: true,
			every: BLOCK_TIME_MS,
			forgetUnshown: false
		});
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		set(2);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(read).toHaveBeenCalledTimes(2);

		set(1);

		expect(value.current).toBe(1);
		expect(value.reading).toBe(false);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("reads nothing at its period's tick while it waits for typing to stop", async () => {
		vi.useFakeTimers();
		const read = vi.fn(() => Promise.resolve(1));
		create(() => read, { debounce: true, every: INPUT_DEBOUNCE_MS - 1 });

		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
		expect(read).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(read).toHaveBeenCalledTimes(1);
	});

	// Two values show one key, and the other's terms reverted: the value
	// kept from before this key was first read is not this key's to show again
	it('keeps no old value once the key it turned to has been read, though the key is emptied after', async () => {
		let answers = true;
		const read = (n: number) =>
			n === 1 || answers ? Promise.resolve(n) : new Promise<number>(() => {});
		const input = $state({ value: 1 });
		let value!: Web3Value<number>;
		destroy = $effect.root(() => {
			value = new Web3Value({
				label: 'read test value',
				forgetUnshown: true,
				keepWhileLoading: true,
				read,
				of: () => [input.value],
				...alone
			});
			$effect(() => void value.current);
		});
		flushSync();
		const set = (next: number) => {
			input.value = next;
			flushSync();
		};
		await settle();
		const stopOther = $effect.root(() => {
			const other = new Web3Value({
				label: 'read test value',
				droppedBy: 'quotes',
				read,
				of: () => [2],
				...alone
			});
			$effect(() => void other.current);
		});
		flushSync();
		set(2);
		await settle();
		expect(value.current).toBe(2);

		answers = false;
		drop(['quotes']);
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

	// Typed past and typed back before typing stopped: the read of what it
	// came back to waits like any other. Found by the table (valueTable)
	it('is loading while a read waits for typing to stop, also for inputs it was read for before', async () => {
		vi.useFakeTimers();
		const read = vi.fn((n: number) => Promise.resolve(n));
		const { value, set } = create((n) => () => read(n), { debounce: true });
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(value.current).toBe(1);

		set(2);
		set(1);

		expect(read).toHaveBeenCalledTimes(1);
		expect(value.loading).toBe(true);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(read).toHaveBeenCalledTimes(2);
		expect(value.current).toBe(1);
		expect(value.loading).toBe(false);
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
		expect(value.reading).toBe(false);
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
		expect(value.reading).toBe(true);
		expect(value.loading).toBe(false);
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
		expect(value.reading).toBe(true);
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
		await gone();

		pending.resolve(1);
		await settle();
		expect(value.current).toBeNull();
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
			expect(value.reading).toBe(true);

			await vi.advanceTimersByTimeAsync(1000);
			expect(value.current).toBe(3);
			expect(value.reading).toBe(false);
		});

		// A transaction landed while it ran: what it brings is from before
		it('replaces a read that began before a transaction landed, and drops what it brings', async () => {
			const older = deferred<number>();
			const newer = deferred<number>();
			const reads = [Promise.resolve(0), older.promise, newer.promise];
			const { value } = create(() => () => reads.shift()!, { invalidatedBy: 'legacy' });
			await settle();
			value.refresh();
			flushSync();

			void invalidate(['legacy']);
			value.refresh();
			flushSync();
			older.resolve(1);
			await settle();
			expect(value.current).toBe(0);
			expect(value.reading).toBe(true);

			newer.resolve(2);
			await settle();
			expect(value.current).toBe(2);
			expect(value.reading).toBe(false);
		});

		it('leaves the failure of a read it replaced to the new read', async () => {
			const older = deferred<number>();
			const newer = deferred<number>();
			const reads = [Promise.resolve(0), older.promise, newer.promise];
			const { value } = create(() => () => reads.shift()!, { invalidatedBy: 'legacy' });
			await settle();
			value.refresh();
			flushSync();
			void invalidate(['legacy']);
			value.refresh();
			flushSync();

			older.reject(new Error('rpc down'));
			await settle();
			expect(value.error).toBeNull();
			expect(value.reading).toBe(true);

			newer.resolve(2);
			await settle();
			expect(value.current).toBe(2);
			expect(value.error).toBeNull();
			expect(value.reading).toBe(false);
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

		// The loan on its page is a new object once a block: `of` runs again
		// and returns the same, between the failure and its retry
		it('reads again when its `of` ran again with the same key meanwhile', async () => {
			const read = vi.fn(rpcDown).mockRejectedValueOnce(new Error('rpc down'));
			read.mockResolvedValueOnce(7 as never);
			const { value, set } = create(
				() => read,
				{},
				1,
				(n) => n % 2
			);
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
			await gone();

			expect(vi.getTimerCount()).toBe(0);
			await tick(10 * 60_000);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('leaves no timer once its owner is gone, for a value that is kept unshown too', async () => {
			create(() => rpcDown, { forgetUnshown: false });
			await tick(0);
			expect(vi.getTimerCount()).toBe(1);

			await gone();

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
		it('takes a list of kinds', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(() => read, { invalidatedBy: ['balances', 'loans'] });
			await settle();

			await invalidate(['loans']);
			flushSync();

			expect(read).toHaveBeenCalledTimes(2);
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
			await gone();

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

	// A step built from the value reverted in its simulation (flowContext)
	describe('droppedBy', () => {
		it('drops the value at once when the quotes are invalidated, and reads it again', async () => {
			let n = 0;
			const fresh = deferred<number>();
			const { value } = create(() => () => (++n === 1 ? Promise.resolve(1) : fresh.promise), {
				droppedBy: 'quotes'
			});
			await settle();
			expect(value.current).toBe(1);

			drop(['quotes']);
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
			const { value } = create(() => read, { droppedBy: 'quotes' });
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

			drop(['quotes']);
			flushSync();

			expect(value.current).toBe(1);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('drops the value kept from the previous inputs too', async () => {
			const next = deferred<number>();
			const { value, set } = create((n) => () => (n === 1 ? Promise.resolve(1) : next.promise), {
				droppedBy: 'quotes',
				keepWhileLoading: true
			});
			await settle();
			set(2);
			expect(value.current).toBe(1);

			drop(['quotes']);
			flushSync();

			expect(value.current).toBeNull();
		});

		it('reads once typing stops, not before, when it is waiting for that', async () => {
			vi.useFakeTimers();
			const read = vi.fn(() => Promise.resolve(1));
			const { value, set } = create(() => read, { droppedBy: 'quotes', debounce: true });
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			set(2);

			drop(['quotes']);
			flushSync();
			expect(read).toHaveBeenCalledTimes(1);
			expect(value.loading).toBe(true);

			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is not asked again once its owner is gone', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(() => read, { droppedBy: 'quotes' });
			await settle();
			await gone();

			drop(['quotes']);
			flushSync();

			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	// The drop is counted, so what a value read before it is told from what it
	// reads after, with nothing registered while nothing shows it
	describe('droppedBy, dropped while nothing shows it', () => {
		// Terms of a market, kept for a visit back (no `forgetUnshown`), shown
		// once and left
		async function leftQuote(options: Partial<Web3ValueOptions<number>> = {}) {
			const market = { price: 100 };
			const read = vi.fn((_pair: string) => Promise.resolve(market.price));
			const pair = $state({ name: 'eth/bold' });
			const quote = new Web3Value<number>({
				label: 'read a quote',
				droppedBy: 'quotes',
				read,
				of: () => [pair.name],
				...options
			});
			const stop = show(() => quote.current);
			await settle();
			stop();
			await settle();
			return { market, read, quote, pair };
		}

		it('hands whoever asks for the value held what a read after the drop brings', async () => {
			const { market, quote, read } = await leftQuote();
			expect(await quote.loadedValue()).toBe(100);

			market.price = 90;
			drop(['quotes']);

			expect(quote.current).toBeNull();
			expect(quote.updatedAt).toBeNull();
			expect(await quote.loadedValue()).toBe(90);
			expect(read).toHaveBeenCalledTimes(2);
			expect(quote.current).toBe(90);
			expect(quote.updatedAt).not.toBeNull();
		});

		it('reads it again as it comes to be shown, within the block, and shows none of the terms dropped', async () => {
			const { market, quote, read } = await leftQuote();

			market.price = 90;
			drop(['quotes']);
			const seen: (number | null)[] = [];
			destroy = show(() => seen.push(quote.current));
			await settle();

			expect(seen).not.toContain(100);
			expect(seen.at(-1)).toBe(90);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('hands the reader none of the terms dropped as what it held', async () => {
			const previous: (number | null)[] = [];
			const { quote } = await leftQuote({
				read: undefined,
				readWith: (context) => {
					previous.push(context.previous);
					return Promise.resolve(100);
				}
			});
			await quote.loadedValue();

			drop(['quotes']);
			await quote.loadedValue();

			expect(previous.at(-1)).toBeNull();
		});

		it('replaces a read that began before the drop, for whoever asks after it', async () => {
			const old = deferred<number>();
			const read = vi
				.fn<(pair: string) => Promise<number>>()
				.mockReturnValueOnce(old.promise)
				.mockResolvedValueOnce(90);
			const quote = new Web3Value<number>({
				label: 'read a quote',
				droppedBy: 'quotes',
				read,
				of: () => ['eth/bold']
			});
			const before = quote.loadedValue();

			drop(['quotes']);
			const after = quote.loadedValue();
			old.resolve(100);

			expect(await after).toBe(90);
			// Whoever waited on the read replaced waits for its replacement
			expect(await before).toBe(90);
		});

		it('carries none of the terms dropped over to other inputs it is shown for', async () => {
			const next = deferred<number>();
			const { quote, pair, read } = await leftQuote({ keepWhileLoading: true });
			read.mockReturnValueOnce(next.promise);

			drop(['quotes']);
			pair.name = 'reth/bold';
			const seen: (number | null)[] = [];
			destroy = show(() => seen.push(quote.current));
			await settle();

			expect(seen).not.toContain(100);
		});

		it('keeps the value through a drop of other terms', async () => {
			const { quote, read } = await leftQuote();

			drop(['loans']);

			expect(quote.current).toBe(100);
			expect(await quote.loadedValue()).toBe(100);
			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	// An `of` that returns the same for inputs that differ: the same key
	describe('keyed', () => {
		it('keeps waiting for typing to stop when its `of` runs again and returns the same', async () => {
			vi.useFakeTimers();
			const read = vi.fn(() => Promise.resolve(1));
			const { set } = create(
				() => read,
				{ debounce: true },
				1,
				(n) => n % 2
			);
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
			set(3);
			await vi.advanceTimersByTimeAsync(1);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads on a refresh that comes in the same flush as a run with the same key', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value, input } = create(
				() => read,
				{},
				1,
				(n) => n % 2
			);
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
			const { value, set } = create((n) => () => read(n), {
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
				() =>
					(_previous: number | null, { signal }) => {
						signals.push(signal);
						return new Promise<number>((_resolve, reject) =>
							signal.addEventListener('abort', () => reject(signal.reason))
						);
					},
				{ forgetUnshown: false }
			);
			set(2);
			await settle();

			expect(signals[0]!.aborted).toBe(true);
			expect(signals[1]!.aborted).toBe(false);
			expect(errorSpy).not.toHaveBeenCalled();
		});

		// The refresh cancelled the read from before the transaction, and the
		// `of` ran again (same key) before the cancel settled: it gave up, so
		// nothing read what the transaction changed
		it('reads after a transaction when its `of` runs again with the same key meanwhile', async () => {
			const older = deferred<number>();
			const reads = [older.promise, Promise.resolve(2)];
			const read = vi.fn(() => reads.shift()!);
			const { value, set } = create(
				() => read,
				{ invalidatedBy: 'balances' },
				1,
				(n) => n % 2
			);

			void invalidate(['balances']);
			set(3);
			await settle();

			expect(read).toHaveBeenCalledTimes(2);
			expect(value.current).toBe(2);
		});
	});
});
