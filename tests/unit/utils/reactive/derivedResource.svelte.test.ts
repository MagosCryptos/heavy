import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import {
	DerivedResource,
	type DerivedResourceOptions
} from '#lib/utils/reactive/derivedResource.svelte.js';
import { invalidate } from '#lib/utils/reactive/invalidation.js';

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

describe('DerivedResource', () => {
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

	// The input is a $state the source reads, so changing it re-runs the effect.
	function create<T>(
		source: (input: number) => (() => Promise<T>) | null,
		options: Partial<DerivedResourceOptions> = {},
		initial = 1
	) {
		const input = $state({ value: initial });
		let value!: DerivedResource<T>;
		destroy = $effect.root(() => {
			value = new DerivedResource(() => source(input.value), {
				label: 'load test value',
				...options
			});
		});
		flushSync();
		return {
			value,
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

	it('debounces: rapid input changes make one load, for the last inputs', async () => {
		vi.useFakeTimers();
		const load = vi.fn((n: number) => Promise.resolve(n));
		const { value, set } = create((n) => () => load(n), { debounce: 300 });

		set(2);
		set(3);
		await vi.advanceTimersByTimeAsync(299);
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
		expect(value.error).toBeNull();

		set(2);
		await settle();
		expect(value.error).toBe(rpcDown);

		set(3);
		expect(value.error).toBeNull();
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

	it('drops a response that lands after it was destroyed', async () => {
		const pending = deferred<number>();
		const { value } = create(() => () => pending.promise);
		destroy?.();
		destroy = undefined;

		pending.resolve(1);
		await settle();
		expect(value.current).toBeNull();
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
});
