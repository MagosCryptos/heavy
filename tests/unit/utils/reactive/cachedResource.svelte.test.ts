import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { onlineManager } from '@tanstack/query-core';
import {
	CachedResource,
	queryClient,
	readShared,
	type CachedResourceOptions
} from '#lib/utils/reactive/cachedResource.svelte.js';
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
	extra: Partial<CachedResourceOptions<T>> = {}
) {
	return new CachedResource<T>({
		key,
		read,
		label: 'read test value',
		fallbackMessage: 'Failed to read test value',
		...extra
	});
}

let visibility: DocumentVisibilityState = 'visible';

// As a browser has it: both properties, and an event that bubbles from the document
function setVisibility(value: DocumentVisibilityState) {
	visibility = value;
	document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

describe('CachedResource', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.useFakeTimers();
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		visibility = 'visible';
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => visibility
		});
		Object.defineProperty(document, 'hidden', {
			configurable: true,
			get: () => visibility === 'hidden'
		});
	});

	afterEach(() => {
		queryClient.clear();
		errorSpy.mockRestore();
		vi.useRealTimers();
		Reflect.deleteProperty(document, 'visibilityState');
		Reflect.deleteProperty(document, 'hidden');
	});

	describe('fetch', () => {
		it('holds nothing, and reads nothing, until asked', () => {
			const read = vi.fn(() => Promise.resolve(1));
			const resource = create(read);

			expect(resource.current).toBe(null);
			expect(resource.loading).toBe(false);
			expect(resource.error).toBe(null);
			expect(resource.lastUpdated).toBe(null);
			expect(read).not.toHaveBeenCalled();
		});

		it('loads the value, and says it is loading from the moment it starts', async () => {
			const gate = deferred<number>();
			const resource = create(() => gate.promise);
			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));

			const pending = resource.fetch();
			expect(resource.loading).toBe(true);

			gate.resolve(7);
			await pending;

			expect(resource.current).toBe(7);
			expect(resource.loading).toBe(false);
			expect(resource.lastUpdated).toEqual(new Date('2026-01-03T12:00:00Z'));
		});

		it('keeps the last value, and sets error, when a read fails', async () => {
			let next: Promise<number> = Promise.resolve(1);
			const resource = create(() => next);
			await resource.fetch();

			next = Promise.reject(new Error('RPC down'));
			await resource.fetch();

			expect(resource.current).toBe(1);
			expect(resource.error?.message).toBe('RPC down');
			expect(resource.loading).toBe(false);
		});

		it('says when the failure happened, for as long as it reports one', async () => {
			let next: Promise<number> = Promise.reject(new Error('RPC down'));
			const resource = create(() => next);
			expect(resource.failedAt).toBe(null);

			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));
			await resource.fetch();
			expect(resource.failedAt).toEqual(new Date('2026-01-03T12:00:00Z'));

			next = Promise.resolve(1);
			await resource.fetch();
			expect(resource.failedAt).toBe(null);
		});

		it('wraps what is thrown when it is not an Error', async () => {
			const resource = create(() => Promise.reject('string error'));

			await resource.fetch();

			expect(resource.error).toBeInstanceOf(Error);
			expect(resource.error?.message).toBe('Failed to read test value');
		});

		it('logs a failure once', async () => {
			const resource = create(() => Promise.reject(new Error('RPC down')));

			await resource.fetch();
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledWith('Failed to read test value:', expect.any(Error));
		});

		it('reads a failing value once: the next poll is the retry', async () => {
			const read = vi.fn(() => Promise.reject(new Error('RPC down')));
			const resource = create(read);

			await resource.fetch();
			await vi.advanceTimersByTimeAsync(60_000);

			expect(read).toHaveBeenCalledTimes(1);
		});

		// A failed read is what raises the RPC-down banner: a browser that says it
		// is offline must still attempt the read
		it('reads when the browser says it is offline', async () => {
			onlineManager.setOnline(false);
			try {
				const read = vi.fn(() => Promise.resolve(4));
				const resource = create(read);

				await resource.fetch();

				expect(resource.current).toBe(4);
			} finally {
				onlineManager.setOnline(true);
			}
		});

		it('does not log the failure again when the store is stopped', async () => {
			const resource = create(() => Promise.reject(new Error('RPC down')));
			const stop = resource.start(60_000);
			await vi.advanceTimersByTimeAsync(0);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			stop();
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).toHaveBeenCalledTimes(1);
		});

		it('has no error while the next read runs, and none once it succeeds', async () => {
			let next: Promise<number> = Promise.resolve(1);
			const resource = create(() => next);
			// With a value held, the failure that follows leaves it in place
			await resource.fetch();
			next = Promise.reject(new Error('RPC down'));
			await resource.fetch();
			expect(resource.error).not.toBe(null);

			const gate = deferred<number>();
			next = gate.promise;
			const pending = resource.fetch();
			expect(resource.error).toBe(null);

			gate.resolve(2);
			await pending;
			expect(resource.error).toBe(null);
			expect(resource.current).toBe(2);
		});

		// A polled value whose read keeps failing lost its failure at each read
		it('keeps the last failure while the next read runs, a value never read included', async () => {
			let next: Promise<number> = Promise.reject(new Error('RPC down'));
			const resource = create(() => next);
			await resource.fetch();
			expect(resource.lastFailure?.message).toBe('RPC down');

			const gate = deferred<number>();
			next = gate.promise;
			const pending = resource.fetch();
			expect(resource.error).toBe(null);
			expect(resource.lastFailure?.message).toBe('RPC down');

			gate.resolve(2);
			await pending;
			expect(resource.lastFailure).toBe(null);
		});

		it('hands the read the value it last had', async () => {
			const seen: (number | null)[] = [];
			const resource = create<number>((previous) => {
				seen.push(previous);
				return Promise.resolve((previous ?? 0) + 1);
			});

			await resource.fetch();
			await resource.fetch();

			expect(seen).toEqual([null, 1]);
			expect(resource.current).toBe(2);
		});

		// A poll slower than its interval was replaced at every tick, so on a
		// slow RPC no read landed and the value stayed what it was
		it('joins the read in progress, which then lands', async () => {
			const gate = deferred<number>();
			const read = vi.fn<() => Promise<number>>().mockResolvedValueOnce(1);
			read.mockReturnValueOnce(gate.promise);
			const resource = create(read);
			await resource.fetch();

			const first = resource.fetch();
			const second = resource.fetch();
			gate.resolve(2);
			await Promise.all([first, second]);

			expect(read).toHaveBeenCalledTimes(2);
			expect(resource.current).toBe(2);
		});

		// It can't show what the transaction changed
		it('replaces a read in progress that began before a transaction landed, and drops its answer', async () => {
			const gate = deferred<number>();
			const reads = [Promise.resolve(1), gate.promise, Promise.resolve(3)];
			const resource = create(() => reads.shift()!);
			await resource.fetch();
			const old = resource.fetch();

			await invalidate([]);
			await resource.fetch();
			gate.resolve(2);
			await old;

			expect(resource.current).toBe(3);
		});

		it('replaces one that began before a transaction landed though no value is held yet', async () => {
			const gate = deferred<number>();
			const reads = [gate.promise, Promise.resolve(3)];
			const resource = create(() => reads.shift()!);
			const old = resource.fetch();

			await invalidate([]);
			const fresh = resource.fetch();
			gate.resolve(2);
			await Promise.all([old, fresh]);

			expect(resource.current).toBe(3);
		});

		// The troves' live read: a chain listing hands over the reads it made
		it('replaces a read in progress for an argument with other fields, and joins one with the same', async () => {
			type Arg = { borrower: string; prefetched?: string };
			const gate = deferred<string>();
			const read = vi.fn((_previous: string | null, { prefetched }: Arg) =>
				prefetched ? Promise.resolve(prefetched) : gate.promise
			);
			const resource = new CachedResource<string, Arg>({
				key: ['test', keys++],
				read,
				label: 'read test value',
				fallbackMessage: 'Failed to read test value'
			});
			await resource.fetch({ borrower: '0xa', prefetched: 'listed' });

			const polled = resource.fetch({ borrower: '0xa' });
			void resource.fetch({ borrower: '0xa' });
			expect(read).toHaveBeenCalledTimes(2);
			await resource.fetch({ borrower: '0xa', prefetched: 'listed again' });
			expect(read).toHaveBeenCalledTimes(3);
			gate.resolve('polled');
			await polled;

			expect(resource.current).toBe('listed again');
		});

		it('shares a read in progress before there is any value', async () => {
			const gate = deferred<number>();
			const read = vi.fn(() => gate.promise);
			const resource = create(read);

			const a = resource.fetch();
			const b = resource.fetch();
			gate.resolve(5);
			await Promise.all([a, b]);

			expect(read).toHaveBeenCalledTimes(1);
			expect(resource.current).toBe(5);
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

		function inEffect(call: (resource: CachedResource<{ n: number }>) => void) {
			let reads = 0;
			let runs = 0;
			// Capped, so a loop ends in a failing count rather than a hung run
			const resource = create(() =>
				reads < 20 ? Promise.resolve({ n: ++reads }) : new Promise<{ n: number }>(() => {})
			);
			destroy = $effect.root(() => {
				$effect(() => {
					runs++;
					call(resource);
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
			const { runs } = inEffect((resource) => void resource.fetch());

			await settle();

			expect(runs()).toBe(1);
		});

		it('start does not subscribe the effect to the value', async () => {
			const { runs } = inEffect((resource) => void resource.start(60_000));

			await settle();

			expect(runs()).toBe(1);
		});
	});

	describe('invalidatedBy', () => {
		it('reads again when its kind of data changes, once a value has been read', async () => {
			let n = 0;
			const resource = create(() => Promise.resolve(++n), undefined, { invalidatedBy: 'branches' });
			await resource.fetch();

			await invalidate(['branches']);

			expect(resource.current).toBe(2);
		});

		it('reads nothing before a value has been asked for', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(read, undefined, { invalidatedBy: 'branches' });

			await invalidate(['branches']);

			expect(read).not.toHaveBeenCalled();
		});

		it('leaves it alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const resource = create(read, undefined, { invalidatedBy: 'branches' });
			await resource.fetch();

			await invalidate(['earn']);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads nothing once cleared, until it is asked for again', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const resource = create(read, undefined, { invalidatedBy: 'branches' });
			await resource.fetch();
			resource.clear();

			await invalidate(['branches']);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads again when its first read failed', async () => {
			const reads = [() => Promise.reject(new Error('RPC down')), () => Promise.resolve(2)];
			const resource = create(() => reads.shift()!(), undefined, { invalidatedBy: 'branches' });
			await resource.fetch();
			expect(resource.current).toBe(null);

			await invalidate(['branches']);

			expect(resource.current).toBe(2);
		});

		it('reads again when a failed read emptied the value', async () => {
			const reads = [
				() => Promise.resolve(1),
				() => Promise.reject(new Error('RPC down')),
				() => Promise.resolve(3)
			];
			const resource = create(() => reads.shift()!(), undefined, {
				invalidatedBy: 'branches',
				dropOnFailure: true
			});
			await resource.fetch();
			await resource.fetch();
			expect(resource.current).toBe(null);

			await invalidate(['branches']);

			expect(resource.current).toBe(3);
		});

		it('replaces a read in progress, which began before the transaction landed', async () => {
			const gate = deferred<number>();
			const reads = [Promise.resolve(1), gate.promise, Promise.resolve(3)];
			const resource = create(() => reads.shift()!, undefined, { invalidatedBy: 'branches' });
			await resource.fetch();
			const old = resource.fetch();

			await invalidate(['branches']);
			gate.resolve(2);
			await old;

			expect(resource.current).toBe(3);
		});
	});

	// The branch figures: one multicall that three stores share
	describe('readShared', () => {
		it('shares a read in progress, and reads again once it has landed', async () => {
			const gate = deferred<number>();
			const read = vi.fn<() => Promise<number>>().mockReturnValueOnce(gate.promise);
			read.mockResolvedValueOnce(2);
			const key = ['test', keys++];

			const first = readShared(key, read);
			const second = readShared(key, read);
			gate.resolve(1);
			expect(await Promise.all([first, second])).toEqual([1, 1]);
			expect(await readShared(key, read)).toBe(2);
			expect(read).toHaveBeenCalledTimes(2);
		});

		// A refresh after a transaction that joined it would be handed the
		// figures from before
		it('starts another for a caller after a transaction landed, and leaves the old one to its own', async () => {
			const gate = deferred<number>();
			const read = vi.fn<() => Promise<number>>().mockReturnValueOnce(gate.promise);
			read.mockResolvedValueOnce(2);
			const key = ['test', keys++];

			const before = readShared(key, read);
			await invalidate([]);
			const after = readShared(key, read);
			gate.resolve(1);

			expect(await before).toBe(1);
			expect(await after).toBe(2);
		});
	});

	describe('dropOnFailure', () => {
		function failing(dropOnFailure: boolean) {
			const reads = [Promise.resolve(1), Promise.reject(new Error('RPC down')), Promise.resolve(3)];
			let next = 0;
			return create(() => reads[next++]!, ['test', keys++], { dropOnFailure });
		}

		it('empties the value when a read fails, keeps it empty while the retry runs, and fills it when one lands', async () => {
			const resource = failing(true);
			await resource.fetch();
			expect(resource.current).toBe(1);

			await resource.fetch();
			expect(resource.current).toBe(null);
			expect(resource.error?.message).toBe('RPC down');

			const retry = resource.fetch();
			expect(resource.current).toBe(null);
			await retry;
			expect(resource.current).toBe(3);
			expect(resource.error).toBe(null);
		});

		it('leaves the last value when it is off', async () => {
			const resource = failing(false);
			await resource.fetch();
			await resource.fetch();

			expect(resource.current).toBe(1);
			expect(resource.error?.message).toBe('RPC down');
		});

		it('hands the next read the last value read, though a failure emptied it', async () => {
			const seen: (number | null)[] = [];
			const results = [
				() => Promise.resolve(1),
				() => Promise.reject(new Error('RPC down')),
				() => Promise.resolve(3)
			];
			const resource = create<number>(
				(previous) => {
					seen.push(previous);
					return results.shift()!();
				},
				undefined,
				{ dropOnFailure: true }
			);
			await resource.fetch();
			await resource.fetch();
			expect(resource.current).toBe(null);

			await resource.fetch();

			expect(seen).toEqual([null, 1, 1]);
		});

		it('empties when it was read along with the value', async () => {
			const resource = failing(true);
			await resource.fetch();
			expect(resource.lastUpdated).not.toBe(null);

			await resource.fetch();

			expect(resource.current).toBe(null);
			expect(resource.lastUpdated).toBe(null);
		});
	});

	describe('clear', () => {
		it('forgets the value', async () => {
			const resource = create(() => Promise.resolve(1));
			await resource.fetch();

			resource.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect(resource.current).toBe(null);
			expect(resource.lastUpdated).toBe(null);
		});

		it('forgets a failure', async () => {
			const resource = create(() => Promise.reject(new Error('RPC down')));
			await resource.fetch();
			expect(resource.lastFailure?.message).toBe('RPC down');

			resource.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect(resource.lastFailure).toBe(null);
		});

		it('drops a read in progress, so it cannot bring the value back', async () => {
			const gate = deferred<number>();
			const resource = create(() => gate.promise);
			const pending = resource.fetch();

			resource.clear();
			gate.resolve(1);
			await pending;
			await vi.advanceTimersByTimeAsync(0);

			expect(resource.current).toBe(null);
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
			return new CachedResource<string, string>({
				key: ['byAccount', keys++],
				argKey: (account) => account.toLowerCase(),
				read: (_previous, account) => read(account),
				label: 'read test value',
				fallbackMessage: 'Failed to read test value',
				...extra
			});
		}

		it("drops one argument's failure when another is read", async () => {
			const gate = deferred<string>();
			const resource = createFor((account) =>
				account === 'A' ? Promise.reject(new Error('RPC down')) : gate.promise
			);
			await resource.fetch('A');
			expect(resource.lastFailure?.message).toBe('RPC down');

			const pending = resource.fetch('B');
			expect(resource.lastFailure).toBe(null);
			gate.resolve('value of B');
			await pending;
		});

		it('reads for the argument it is given, and holds that one only', async () => {
			const resource = createFor((account) => Promise.resolve(`value of ${account}`));

			await resource.fetch('A');
			expect(resource.current).toBe('value of A');

			await resource.fetch('B');
			expect(resource.current).toBe('value of B');
		});

		it("shows nothing of the previous argument's while the next one is read", async () => {
			const gate = deferred<string>();
			const resource = createFor((account) =>
				account === 'A' ? Promise.resolve('value of A') : gate.promise
			);
			await resource.fetch('A');

			const pending = resource.fetch('B');

			expect(resource.current).toBe(null);
			gate.resolve('value of B');
			await pending;
			expect(resource.current).toBe('value of B');
		});

		it('drops a slow read for the previous argument instead of showing it', async () => {
			const slow = deferred<string>();
			const resource = createFor((account) =>
				account === 'A' ? slow.promise : Promise.resolve('b')
			);
			const first = resource.fetch('A');
			await resource.fetch('B');

			slow.resolve('late value of A');
			await first;
			await vi.advanceTimersByTimeAsync(0);

			expect(resource.current).toBe('b');
		});

		it('hands the read the argument it was fetched for', async () => {
			const seen: string[] = [];
			const resource = createFor((account) => {
				seen.push(account);
				return Promise.resolve('v');
			});

			await resource.fetch('0xAbC');

			expect(seen).toEqual(['0xAbC']);
		});

		it('names the value by the argKey, so the same argument in another case is one value', async () => {
			let reads = 0;
			const resource = createFor(() => Promise.resolve(`read ${++reads}`));
			await resource.fetch('0xAbC');
			const cached = resource.current;

			await resource.fetch('0xabc');

			// The second fetch is a read of the same cached value, which it replaces
			expect(cached).toBe('read 1');
			expect(resource.current).toBe('read 2');
			const read = queryClient
				.getQueryCache()
				.findAll({ queryKey: ['byAccount'] })
				.filter((query) => query.state.data !== undefined);
			expect(read).toHaveLength(1);
		});

		it('forgets the value of every argument on clear', async () => {
			const resource = createFor((account) => Promise.resolve(`value of ${account}`));
			await resource.fetch('A');
			await resource.fetch('B');

			resource.clear();
			await vi.advanceTimersByTimeAsync(0);

			expect(resource.current).toBe(null);
			const held = queryClient.getQueryCache().findAll({ queryKey: ['byAccount'] });
			expect(held.length).toBeGreaterThanOrEqual(2);
			expect(held.every((query) => query.state.data === undefined)).toBe(true);
		});

		it('reads again for the same argument when its kind of data changes', async () => {
			let reads = 0;
			const resource = createFor((account) => Promise.resolve(`${account} read ${++reads}`), {
				invalidatedBy: 'earn'
			});
			await resource.fetch('A');

			await invalidate(['earn']);

			expect(resource.current).toBe('A read 2');
		});

		// After an account change the store is cleared: a transaction before the
		// next account is fetched must not read the old one again
		it('reads nothing for the argument it was cleared of when its kind of data changes', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const resource = createFor(read, { invalidatedBy: 'earn' });
			await resource.fetch('A');
			resource.clear();
			await vi.advanceTimersByTimeAsync(0);

			await invalidate(['earn']);

			expect(read).toHaveBeenCalledTimes(1);
			expect(resource.current).toBe(null);
		});

		it('forgets on clear which argument it was given: a fetch without one reads nothing', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const resource = createFor(read);
			await resource.fetch('A');
			resource.clear();

			await resource.fetch();

			expect(read).toHaveBeenCalledTimes(1);
			expect(resource.current).toBe(null);
		});

		it('reads nothing until it is given an argument', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const resource = createFor(read);

			await resource.fetch();

			expect(read).not.toHaveBeenCalled();
			expect(resource.current).toBe(null);
		});

		it('polls nothing until it is given an argument', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const resource = createFor(read);

			const stop = resource.start(1000);
			await vi.advanceTimersByTimeAsync(3000);
			expect(read).not.toHaveBeenCalled();

			await resource.fetch('A');
			expect(read.mock.calls).toEqual([['A']]);
			stop();
		});

		it("hands the read the last value of its own argument, never another's", async () => {
			const seen: (string | null)[] = [];
			const resource = new CachedResource<string, string>({
				key: ['byAccount', keys++],
				argKey: (account) => account,
				read: (previous, account) => {
					seen.push(previous);
					return Promise.resolve(`value of ${account}`);
				},
				label: 'read test value',
				fallbackMessage: 'Failed to read test value'
			});

			await resource.fetch('A');
			await resource.fetch('B');
			await resource.fetch('A');

			expect(seen).toEqual([null, null, 'value of A']);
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
			const resource = create(read);

			const stop = resource.start(1000);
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
			const resource = create(() => Promise.resolve(value));
			const stop = resource.start(1000);
			await vi.advanceTimersByTimeAsync(0);
			expect(resource.current).toBe(1);

			value = 2;
			await vi.advanceTimersByTimeAsync(1000);

			expect(resource.current).toBe(2);
			stop();
		});

		it('stops reading once stopped', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const resource = create(read);
			const stop = resource.start(1000);
			stop();

			await vi.advanceTimersByTimeAsync(5000);

			expect(read).toHaveBeenCalledTimes(1);
		});

		// A store is shared between components: one that stops must not stop
		// the polling another started
		it('polls at the shortest interval among its starts, and a stop ends only its own', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const resource = create(read);
			const stopSlow = resource.start(30_000);
			const stopFast = resource.start(10_000);
			await vi.advanceTimersByTimeAsync(0);
			read.mockClear();

			await vi.advanceTimersByTimeAsync(10_000);
			expect(read).toHaveBeenCalledTimes(1);

			stopFast();
			stopFast();
			read.mockClear();
			await vi.advanceTimersByTimeAsync(30_000);
			expect(read).toHaveBeenCalledTimes(1);

			stopSlow();
			read.mockClear();
			await vi.advanceTimersByTimeAsync(60_000);
			expect(read).not.toHaveBeenCalled();
		});

		it('skips the intervals that fall while the tab is hidden, and reads on return', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const resource = create(read);
			const stop = resource.start(1000);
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
			const resource = create(read);
			const stop = resource.start(1000);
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
