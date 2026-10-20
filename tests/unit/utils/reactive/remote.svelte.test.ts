import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { onlineManager } from '@tanstack/query-core';
import { Remote, queryClient, type RemoteOptions } from '#lib/utils/reactive/remote.svelte.js';
import { invalidate } from '#lib/utils/reactive/invalidation.js';

// A read that the test settles by hand, to control the order reads land in.
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

let keys = 0;

function create<T>(
	read: (previous: T | null) => Promise<T>,
	key: unknown[] = ['test', keys++],
	extra: Partial<RemoteOptions<T>> = {}
) {
	return new Remote<T>({
		key,
		read,
		label: 'read test value',
		fallbackMessage: 'Failed to read test value',
		...extra
	});
}

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(value: DocumentVisibilityState) {
	visibility = value;
	window.dispatchEvent(new Event('visibilitychange'));
}

describe('Remote', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.useFakeTimers();
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		visibility = 'visible';
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => visibility
		});
	});

	afterEach(() => {
		queryClient.clear();
		errorSpy.mockRestore();
		vi.useRealTimers();
		Reflect.deleteProperty(document, 'visibilityState');
	});

	describe('fetch', () => {
		it('holds nothing, and reads nothing, until asked', () => {
			const read = vi.fn(() => Promise.resolve(1));
			const remote = create(read);

			expect(remote.current).toBe(null);
			expect(remote.loading).toBe(false);
			expect(remote.error).toBe(null);
			expect(remote.lastUpdated).toBe(null);
			expect(read).not.toHaveBeenCalled();
		});

		it('loads the value, and says it is loading from the moment it starts', async () => {
			const gate = deferred<number>();
			const remote = create(() => gate.promise);
			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));

			const pending = remote.fetch();
			expect(remote.loading).toBe(true);

			gate.resolve(7);
			await pending;

			expect(remote.current).toBe(7);
			expect(remote.loading).toBe(false);
			expect(remote.lastUpdated).toEqual(new Date('2026-01-03T12:00:00Z'));
		});

		it('keeps the last value, and sets error, when a read fails', async () => {
			let next: Promise<number> = Promise.resolve(1);
			const remote = create(() => next);
			await remote.fetch();

			next = Promise.reject(new Error('RPC down'));
			await remote.fetch();

			expect(remote.current).toBe(1);
			expect(remote.error?.message).toBe('RPC down');
			expect(remote.loading).toBe(false);
		});

		it('says when the failure happened, for as long as it reports one', async () => {
			let next: Promise<number> = Promise.reject(new Error('RPC down'));
			const remote = create(() => next);
			expect(remote.failedAt).toBe(null);

			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));
			await remote.fetch();
			expect(remote.failedAt).toEqual(new Date('2026-01-03T12:00:00Z'));

			next = Promise.resolve(1);
			await remote.fetch();
			expect(remote.failedAt).toBe(null);
		});

		it('wraps what is thrown when it is not an Error', async () => {
			const remote = create(() => Promise.reject('string error'));

			await remote.fetch();

			expect(remote.error).toBeInstanceOf(Error);
			expect(remote.error?.message).toBe('Failed to read test value');
		});

		it('logs a failure once', async () => {
			const remote = create(() => Promise.reject(new Error('RPC down')));

			await remote.fetch();
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledWith('Failed to read test value:', expect.any(Error));
		});

		it('reads a failing value once: the next poll is the retry', async () => {
			const read = vi.fn(() => Promise.reject(new Error('RPC down')));
			const remote = create(read);

			await remote.fetch();
			await vi.advanceTimersByTimeAsync(60_000);

			expect(read).toHaveBeenCalledTimes(1);
		});

		// A failed read is what raises the RPC-down banner: a browser that says it
		// is offline must still attempt the read
		it('reads when the browser says it is offline', async () => {
			onlineManager.setOnline(false);
			try {
				const read = vi.fn(() => Promise.resolve(4));
				const remote = create(read);

				await remote.fetch();

				expect(remote.current).toBe(4);
			} finally {
				onlineManager.setOnline(true);
			}
		});

		it('does not log the failure again when the store is stopped', async () => {
			const remote = create(() => Promise.reject(new Error('RPC down')));
			const stop = remote.start(60_000);
			await vi.advanceTimersByTimeAsync(0);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			stop();
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).toHaveBeenCalledTimes(1);
		});

		it('has no error while the next read runs, and none once it succeeds', async () => {
			let next: Promise<number> = Promise.resolve(1);
			const remote = create(() => next);
			// With a value held, the failure that follows leaves it in place
			await remote.fetch();
			next = Promise.reject(new Error('RPC down'));
			await remote.fetch();
			expect(remote.error).not.toBe(null);

			const gate = deferred<number>();
			next = gate.promise;
			const pending = remote.fetch();
			expect(remote.error).toBe(null);

			gate.resolve(2);
			await pending;
			expect(remote.error).toBe(null);
			expect(remote.current).toBe(2);
		});

		it('hands the read the value it last had', async () => {
			const seen: (number | null)[] = [];
			const remote = create<number>((previous) => {
				seen.push(previous);
				return Promise.resolve((previous ?? 0) + 1);
			});

			await remote.fetch();
			await remote.fetch();

			expect(seen).toEqual([null, 1]);
			expect(remote.current).toBe(2);
		});

		it('applies only the newest read: one that lands after it is dropped', async () => {
			const first = deferred<number>();
			const reads = [Promise.resolve(1), first.promise, Promise.resolve(3)];
			const remote = create(() => reads.shift()!);
			await remote.fetch();

			const stale = remote.fetch();
			await remote.fetch();
			first.resolve(2);
			await stale;

			expect(remote.current).toBe(3);
		});

		it('shares a read in progress before there is any value', async () => {
			const gate = deferred<number>();
			const read = vi.fn(() => gate.promise);
			const remote = create(read);

			const a = remote.fetch();
			const b = remote.fetch();
			gate.resolve(5);
			await Promise.all([a, b]);

			expect(read).toHaveBeenCalledTimes(1);
			expect(remote.current).toBe(5);
		});
	});

	// The dashboard fetches from an $effect: if the call read the fields the
	// read then writes, the effect would run again each time a value landed
	describe('called from an effect', () => {
		let destroy: (() => void) | undefined;

		afterEach(() => {
			destroy?.();
			destroy = undefined;
		});

		function inEffect(call: (remote: Remote<{ n: number }>) => void) {
			let reads = 0;
			let runs = 0;
			// Capped, so a loop ends in a failing count rather than a hung run
			const remote = create(() =>
				reads < 20 ? Promise.resolve({ n: ++reads }) : new Promise<{ n: number }>(() => {})
			);
			destroy = $effect.root(() => {
				$effect(() => {
					runs++;
					call(remote);
				});
			});
			flushSync();
			return { runs: () => runs };
		}

		async function settle() {
			await vi.advanceTimersByTimeAsync(0);
			flushSync();
			await vi.advanceTimersByTimeAsync(0);
		}

		it('fetch does not subscribe the effect to the value', async () => {
			const { runs } = inEffect((remote) => void remote.fetch());

			await settle();

			expect(runs()).toBe(1);
		});

		it('start does not subscribe the effect to the value', async () => {
			const { runs } = inEffect((remote) => void remote.start(60_000));

			await settle();

			expect(runs()).toBe(1);
		});
	});

	describe('invalidatedBy', () => {
		it('reads again when its kind of data changes, once a value has been read', async () => {
			let n = 0;
			const remote = create(() => Promise.resolve(++n), undefined, { invalidatedBy: 'branches' });
			await remote.fetch();

			await invalidate(['branches']);

			expect(remote.current).toBe(2);
		});

		it('reads nothing before a value has been asked for', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(read, undefined, { invalidatedBy: 'branches' });

			await invalidate(['branches']);

			expect(read).not.toHaveBeenCalled();
		});

		it('leaves it alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const remote = create(read, undefined, { invalidatedBy: 'branches' });
			await remote.fetch();

			await invalidate(['earn']);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('replaces a read in progress, which began before the transaction landed', async () => {
			const gate = deferred<number>();
			const reads = [Promise.resolve(1), gate.promise, Promise.resolve(3)];
			const remote = create(() => reads.shift()!, undefined, { invalidatedBy: 'branches' });
			await remote.fetch();
			const old = remote.fetch();

			await invalidate(['branches']);
			gate.resolve(2);
			await old;

			expect(remote.current).toBe(3);
		});
	});

	describe('dropOnFailure', () => {
		function failing(dropOnFailure: boolean) {
			const reads = [Promise.resolve(1), Promise.reject(new Error('RPC down')), Promise.resolve(3)];
			let next = 0;
			return create(() => reads[next++]!, ['test', keys++], { dropOnFailure });
		}

		it('empties the value when a read fails, keeps it empty while the retry runs, and fills it when one lands', async () => {
			const remote = failing(true);
			await remote.fetch();
			expect(remote.current).toBe(1);

			await remote.fetch();
			expect(remote.current).toBe(null);
			expect(remote.error?.message).toBe('RPC down');

			const retry = remote.fetch();
			expect(remote.current).toBe(null);
			await retry;
			expect(remote.current).toBe(3);
			expect(remote.error).toBe(null);
		});

		it('leaves the last value when it is off', async () => {
			const remote = failing(false);
			await remote.fetch();
			await remote.fetch();

			expect(remote.current).toBe(1);
			expect(remote.error?.message).toBe('RPC down');
		});
	});

	describe('clear', () => {
		it('forgets the value', async () => {
			const remote = create(() => Promise.resolve(1));
			await remote.fetch();

			remote.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect(remote.current).toBe(null);
			expect(remote.lastUpdated).toBe(null);
		});

		it('drops a read in progress, so it cannot bring the value back', async () => {
			const gate = deferred<number>();
			const remote = create(() => gate.promise);
			const pending = remote.fetch();

			remote.clear();
			gate.resolve(1);
			await pending;
			await vi.advanceTimersByTimeAsync(0);

			expect(remote.current).toBe(null);
		});

		it('leaves the values under other keys', async () => {
			const kept = create(() => Promise.resolve('kept'));
			const cleared = create(() => Promise.resolve('gone'));
			await kept.fetch();
			await cleared.fetch();

			cleared.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect(kept.current).toBe('kept');
		});
	});

	// A value read for something, such as an account: what stood in for a
	// store's own latest-wins guard and its clear on a switch
	describe('a value read for an argument', () => {
		function createFor(read: (account: string) => Promise<string>, extra = {}) {
			return new Remote<string, string>({
				key: ['byAccount', keys++],
				argKey: (account) => account.toLowerCase(),
				read: (_previous, account) => read(account),
				label: 'read test value',
				fallbackMessage: 'Failed to read test value',
				...extra
			});
		}

		it('reads for the argument it is given, and holds that one only', async () => {
			const remote = createFor((account) => Promise.resolve(`value of ${account}`));

			await remote.fetch('A');
			expect(remote.current).toBe('value of A');

			await remote.fetch('B');
			expect(remote.current).toBe('value of B');
		});

		it("shows nothing of the previous argument's while the next one is read", async () => {
			const gate = deferred<string>();
			const remote = createFor((account) =>
				account === 'A' ? Promise.resolve('value of A') : gate.promise
			);
			await remote.fetch('A');

			const pending = remote.fetch('B');

			expect(remote.current).toBe(null);
			gate.resolve('value of B');
			await pending;
			expect(remote.current).toBe('value of B');
		});

		it('drops a slow read for the previous argument instead of showing it', async () => {
			const slow = deferred<string>();
			const remote = createFor((account) =>
				account === 'A' ? slow.promise : Promise.resolve('b')
			);
			const first = remote.fetch('A');
			await remote.fetch('B');

			slow.resolve('late value of A');
			await first;
			await vi.advanceTimersByTimeAsync(0);

			expect(remote.current).toBe('b');
		});

		it('hands the read the argument it was fetched for', async () => {
			const seen: string[] = [];
			const remote = createFor((account) => {
				seen.push(account);
				return Promise.resolve('v');
			});

			await remote.fetch('0xAbC');

			expect(seen).toEqual(['0xAbC']);
		});

		it('names the value by the argKey, so the same argument in another case is one value', async () => {
			let reads = 0;
			const remote = createFor(() => Promise.resolve(`read ${++reads}`));
			await remote.fetch('0xAbC');
			const cached = remote.current;

			await remote.fetch('0xabc');

			// The second fetch is a read of the same cached value, which it replaces
			expect(cached).toBe('read 1');
			expect(remote.current).toBe('read 2');
			const read = queryClient
				.getQueryCache()
				.findAll({ queryKey: ['byAccount'] })
				.filter((query) => query.state.data !== undefined);
			expect(read).toHaveLength(1);
		});

		it('forgets the value of every argument on clear', async () => {
			const remote = createFor((account) => Promise.resolve(`value of ${account}`));
			await remote.fetch('A');
			await remote.fetch('B');

			remote.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect(remote.current).toBe(null);
			const held = queryClient.getQueryCache().findAll({ queryKey: ['byAccount'] });
			expect(held.length).toBeGreaterThanOrEqual(2);
			expect(held.every((query) => query.state.data === undefined)).toBe(true);
		});

		it('reads again for the same argument when its kind of data changes', async () => {
			let reads = 0;
			const remote = createFor((account) => Promise.resolve(`${account} read ${++reads}`), {
				invalidatedBy: 'earn'
			});
			await remote.fetch('A');

			await invalidate(['earn']);

			expect(remote.current).toBe('A read 2');
		});
	});

	describe('a key', () => {
		it('tells apart a bigint from the string that spells it', async () => {
			const a = create(() => Promise.resolve('a'), ['k', 1n]);
			const b = create(() => Promise.resolve('b'), ['k', '1']);

			await a.fetch();
			await b.fetch();

			expect([a.current, b.current]).toEqual(['a', 'b']);
		});

		it('is cleared on its own: a key that begins with it is left', async () => {
			const long = create(() => Promise.resolve('long'), ['k', 1]);
			const short = create(() => Promise.resolve('short'), ['k']);
			await long.fetch();
			await short.fetch();

			short.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect([short.current, long.current]).toEqual([null, 'long']);
		});

		it('is shared: a second store with it sees the value without reading again', async () => {
			const read = vi.fn(() => Promise.resolve(9));
			const a = create(read, ['shared']);
			const b = create(read, ['shared']);

			await a.fetch();
			const stop = b.start(1000);

			expect(read).toHaveBeenCalledTimes(1);
			stop();
		});

		it('tells apart two keys that differ only in a bigint', async () => {
			const a = create(() => Promise.resolve('a'), ['k', 1n]);
			const b = create(() => Promise.resolve('b'), ['k', 2n]);

			await a.fetch();
			await b.fetch();

			expect([a.current, b.current]).toEqual(['a', 'b']);
		});
	});

	describe('start', () => {
		it('reads at once, then every interval', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const remote = create(read);

			const stop = remote.start(1000);
			expect(read).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(999);
			expect(read).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(read).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(1000);
			expect(read).toHaveBeenCalledTimes(3);
			stop();
		});

		it('puts the polled value in the fields', async () => {
			let value = 1;
			const remote = create(() => Promise.resolve(value));
			const stop = remote.start(1000);
			await vi.advanceTimersByTimeAsync(0);
			expect(remote.current).toBe(1);

			value = 2;
			await vi.advanceTimersByTimeAsync(1000);

			expect(remote.current).toBe(2);
			stop();
		});

		it('stops reading once stopped', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const remote = create(read);
			const stop = remote.start(1000);
			stop();

			await vi.advanceTimersByTimeAsync(5000);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('skips the intervals that fall while the tab is hidden, and reads on return', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const remote = create(read);
			const stop = remote.start(1000);
			await vi.advanceTimersByTimeAsync(0);
			expect(read).toHaveBeenCalledTimes(1);

			setVisibility('hidden');
			await vi.advanceTimersByTimeAsync(5000);
			expect(read).toHaveBeenCalledTimes(1);

			setVisibility('visible');
			await vi.advanceTimersByTimeAsync(0);
			expect(read).toHaveBeenCalledTimes(2);
			stop();
		});

		it('does not read on return when the value is not yet an interval old', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const remote = create(read);
			const stop = remote.start(1000);
			await vi.advanceTimersByTimeAsync(0);

			setVisibility('hidden');
			await vi.advanceTimersByTimeAsync(500);
			setVisibility('visible');
			await vi.advanceTimersByTimeAsync(0);

			expect(read).toHaveBeenCalledTimes(1);
			stop();
		});
	});
});
