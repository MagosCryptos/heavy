import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { onlineManager } from '@tanstack/query-core';
import { invalidate, Web3Query } from '#lib/query/index.js';
import { queryClient } from '#lib/query/cache.js';
import type { Web3QueryOptions } from '#lib/query/web3Query.svelte.js';
import { retryDelay } from '#lib/utils/timing.js';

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
	extra: Partial<Web3QueryOptions<T, never>> = {}
) {
	return new Web3Query<T>({
		key,
		read,
		label: 'read test value',
		...extra
	});
}

let visibility: DocumentVisibilityState = 'visible';

// As a browser has it: both properties, and an event that bubbles from the document
function setVisibility(value: DocumentVisibilityState) {
	visibility = value;
	document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

describe('Web3Query', () => {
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

	describe('refresh', () => {
		it('holds nothing, and reads nothing, until asked', () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read);

			expect(query.current).toBe(null);
			expect(query.loading).toBe(false);
			expect(query.error).toBe(null);
			expect(query.updatedAt).toBe(null);
			expect(read).not.toHaveBeenCalled();
		});

		it('loads the value, and says it is loading from the moment it starts', async () => {
			const gate = deferred<number>();
			const query = create(() => gate.promise);
			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));

			const pending = query.refresh();
			expect(query.loading).toBe(true);

			gate.resolve(7);
			await pending;

			expect(query.current).toBe(7);
			expect(query.loading).toBe(false);
			expect(query.updatedAt).toEqual(new Date('2026-01-03T12:00:00Z'));
		});

		it('keeps the last value, and sets error, when a read fails', async () => {
			let next: Promise<number> = Promise.resolve(1);
			const query = create(() => next);
			await query.refresh();

			next = Promise.reject(new Error('RPC down'));
			await query.refresh();

			expect(query.current).toBe(1);
			expect(query.error?.message).toBe('RPC down');
			expect(query.loading).toBe(false);
		});

		it('wraps what is thrown when it is not an Error', async () => {
			const query = create(() => Promise.reject('string error'));

			await query.refresh();

			expect(query.error).toBeInstanceOf(Error);
			expect(query.error?.message).toBe('Failed to read test value');
		});

		it('logs a failure once', async () => {
			const query = create(() => Promise.reject(new Error('RPC down')));

			await query.refresh();
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledWith('Failed to read test value:', expect.any(Error));
		});

		it('reads a failing value once: the next poll is the retry', async () => {
			const read = vi.fn(() => Promise.reject(new Error('RPC down')));
			const query = create(read);

			await query.refresh();
			await vi.advanceTimersByTimeAsync(60_000);

			expect(read).toHaveBeenCalledTimes(1);
		});

		// A failed read is what raises the RPC-down banner: a browser that says it
		// is offline must still attempt the read
		it('reads when the browser says it is offline', async () => {
			onlineManager.setOnline(false);
			try {
				const read = vi.fn(() => Promise.resolve(4));
				const query = create(read);

				await query.refresh();

				expect(query.current).toBe(4);
			} finally {
				onlineManager.setOnline(true);
			}
		});

		it('does not log the failure again when the store is stopped', async () => {
			const query = create(() => Promise.reject(new Error('RPC down')));
			const stop = query.refreshEvery(60_000);
			await vi.advanceTimersByTimeAsync(0);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			stop();
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).toHaveBeenCalledTimes(1);
		});

		// A polled value whose read keeps failing lost its failure at each read
		it('keeps the failure while the next read runs, and drops it once one lands', async () => {
			let next: Promise<number> = Promise.resolve(1);
			const query = create(() => next);
			await query.refresh();
			next = Promise.reject(new Error('RPC down'));
			await query.refresh();

			const gate = deferred<number>();
			next = gate.promise;
			const pending = query.refresh();
			expect(query.loading).toBe(true);
			expect(query.error?.message).toBe('RPC down');

			gate.resolve(2);
			await pending;
			expect(query.error).toBe(null);
			expect(query.current).toBe(2);
		});

		it('keeps the failure of a value never read while it is read again', async () => {
			let next: Promise<number> = Promise.reject(new Error('RPC down'));
			const query = create(() => next);
			await query.refresh();

			const gate = deferred<number>();
			next = gate.promise;
			const pending = query.refresh();
			expect(query.error?.message).toBe('RPC down');

			gate.resolve(2);
			await pending;
			expect(query.error).toBe(null);
		});

		it('hands the read the value it last had', async () => {
			const seen: (number | null)[] = [];
			const query = create<number>((previous) => {
				seen.push(previous);
				return Promise.resolve((previous ?? 0) + 1);
			});

			await query.refresh();
			await query.refresh();

			expect(seen).toEqual([null, 1]);
			expect(query.current).toBe(2);
		});

		// A poll slower than its interval was replaced at every tick, so on a
		// slow RPC no read landed and the value stayed what it was
		it('joins the read in progress, which then lands', async () => {
			const gate = deferred<number>();
			const read = vi.fn<() => Promise<number>>().mockResolvedValueOnce(1);
			read.mockReturnValueOnce(gate.promise);
			const query = create(read);
			await query.refresh();

			const first = query.refresh();
			const second = query.refresh();
			gate.resolve(2);
			await Promise.all([first, second]);

			expect(read).toHaveBeenCalledTimes(2);
			expect(query.current).toBe(2);
		});

		// It can't show what the transaction changed
		it('replaces a read in progress that began before a transaction landed, and drops its answer', async () => {
			const gate = deferred<number>();
			const reads = [Promise.resolve(1), gate.promise, Promise.resolve(3)];
			const query = create(() => reads.shift()!);
			await query.refresh();
			const old = query.refresh();

			await invalidate([]);
			await query.refresh();
			gate.resolve(2);
			await old;

			expect(query.current).toBe(3);
		});

		it('replaces one that began before a transaction landed though no value is held yet', async () => {
			const gate = deferred<number>();
			const reads = [gate.promise, Promise.resolve(3)];
			const query = create(() => reads.shift()!);
			const old = query.refresh();

			await invalidate([]);
			const fresh = query.refresh();
			gate.resolve(2);
			await Promise.all([old, fresh]);

			expect(query.current).toBe(3);
		});

		// The troves' live read: a chain listing hands over the reads it made
		it('replaces a read in progress for an argument with other fields, and joins one with the same', async () => {
			type Arg = { borrower: string; prefetched?: string };
			const gate = deferred<string>();
			const read = vi.fn((_previous: string | null, { prefetched }: Arg) =>
				prefetched ? Promise.resolve(prefetched) : gate.promise
			);
			const query = new Web3Query<string, Arg>({
				key: ['test', keys++],
				read,
				label: 'read test value'
			});
			await query.readFor({ borrower: '0xa', prefetched: 'listed' });

			const polled = query.readFor({ borrower: '0xa' });
			void query.readFor({ borrower: '0xa' });
			expect(read).toHaveBeenCalledTimes(2);
			await query.readFor({ borrower: '0xa', prefetched: 'listed again' });
			expect(read).toHaveBeenCalledTimes(3);
			gate.resolve('polled');
			await polled;

			expect(query.current).toBe('listed again');
		});

		it('shares a read in progress before there is any value', async () => {
			const gate = deferred<number>();
			const read = vi.fn(() => gate.promise);
			const query = create(read);

			const a = query.refresh();
			const b = query.refresh();
			gate.resolve(5);
			await Promise.all([a, b]);

			expect(read).toHaveBeenCalledTimes(1);
			expect(query.current).toBe(5);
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

		function inEffect(call: (query: Web3Query<{ n: number }>) => void) {
			let reads = 0;
			let runs = 0;
			// Capped, so a loop ends in a failing count rather than a hung run
			const query = create(() =>
				reads < 20 ? Promise.resolve({ n: ++reads }) : new Promise<{ n: number }>(() => {})
			);
			destroy = $effect.root(() => {
				$effect(() => {
					runs++;
					call(query);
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

		it('refresh does not subscribe the effect to the value', async () => {
			const { runs } = inEffect((query) => void query.refresh());

			await settle();

			expect(runs()).toBe(1);
		});

		it('refreshEvery does not subscribe the effect to the value', async () => {
			const { runs } = inEffect((query) => void query.refreshEvery(60_000));

			await settle();

			expect(runs()).toBe(1);
		});

		it('ensureLoaded does not subscribe the effect to the value', async () => {
			const { runs } = inEffect((query) => void query.ensureLoaded());

			await settle();

			expect(runs()).toBe(1);
		});

		// What a field asking on mount must not do: read again at each failure
		it('ensureLoaded does not subscribe the effect to a failure either', async () => {
			let runs = 0;
			const read = vi.fn(() => Promise.reject(new Error('RPC down')));
			const query = create(read);
			destroy = $effect.root(() => {
				$effect(() => {
					runs++;
					void query.ensureLoaded();
				});
			});
			flushSync();

			await settle();

			expect(runs).toBe(1);
			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	// For a page that shows a value nobody else may have read yet
	describe('ensureLoaded', () => {
		it('reads it when no value is held', async () => {
			const query = create(() => Promise.resolve(1));

			await query.ensureLoaded();

			expect(query.current).toBe(1);
		});

		it('reads nothing when a value is held, even one that is null', async () => {
			const read = vi.fn(() => Promise.resolve(null));
			const query = create<number | null>(read);
			await query.refresh();

			await query.ensureLoaded();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('joins a read in progress', async () => {
			const gate = deferred<number>();
			const read = vi.fn(() => gate.promise);
			const query = create(read);
			void query.refresh();

			const ensured = query.ensureLoaded();
			gate.resolve(2);
			await ensured;

			expect(read).toHaveBeenCalledTimes(1);
			expect(query.current).toBe(2);
		});

		// The retry reads it on its own schedule, waiting longer after each
		// failure: an ask meanwhile would cut the wait short
		it('leaves a failure to the retry set for it', async () => {
			const read = vi.fn().mockRejectedValueOnce(new Error('RPC down')).mockResolvedValueOnce(3);
			const query = create<number>(read, undefined, { retry: true });
			await query.refresh();

			await query.ensureLoaded();
			expect(read).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(query.current).toBe(3);
		});

		it('reads again after a failure', async () => {
			const read = vi.fn().mockRejectedValueOnce(new Error('RPC down')).mockResolvedValueOnce(3);
			const query = create<number>(read);
			await query.refresh();

			await query.ensureLoaded();

			expect(query.current).toBe(3);
		});
	});

	describe('invalidatedBy', () => {
		it('reads again when its kind of data changes, once a value has been read', async () => {
			let n = 0;
			const query = create(() => Promise.resolve(++n), undefined, { invalidatedBy: 'branches' });
			await query.refresh();

			await invalidate(['branches']);

			expect(query.current).toBe(2);
		});

		it('reads nothing before a value has been asked for', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			create(read, undefined, { invalidatedBy: 'branches' });

			await invalidate(['branches']);

			expect(read).not.toHaveBeenCalled();
		});

		it('leaves it alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read, undefined, { invalidatedBy: 'branches' });
			await query.refresh();

			await invalidate(['earn']);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads nothing once forgotten, until it is asked for again', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read, undefined, { invalidatedBy: 'branches' });
			await query.refresh();
			query.forget();

			await invalidate(['branches']);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads again when its first read failed', async () => {
			const reads = [() => Promise.reject(new Error('RPC down')), () => Promise.resolve(2)];
			const query = create(() => reads.shift()!(), undefined, { invalidatedBy: 'branches' });
			await query.refresh();
			expect(query.current).toBe(null);

			await invalidate(['branches']);

			expect(query.current).toBe(2);
		});

		it('reads again when a failed read emptied the value', async () => {
			const reads = [
				() => Promise.resolve(1),
				() => Promise.reject(new Error('RPC down')),
				() => Promise.resolve(3)
			];
			const query = create(() => reads.shift()!(), undefined, {
				invalidatedBy: 'branches',
				dropOnFailure: true
			});
			await query.refresh();
			await query.refresh();
			expect(query.current).toBe(null);

			await invalidate(['branches']);

			expect(query.current).toBe(3);
		});

		it('replaces a read in progress, which began before the transaction landed', async () => {
			const gate = deferred<number>();
			const reads = [Promise.resolve(1), gate.promise, Promise.resolve(3)];
			const query = create(() => reads.shift()!, undefined, { invalidatedBy: 'branches' });
			await query.refresh();
			const old = query.refresh();

			await invalidate(['branches']);
			gate.resolve(2);
			await old;

			expect(query.current).toBe(3);
		});
	});

	describe('dropOnFailure', () => {
		function failing(dropOnFailure: boolean) {
			const reads = [Promise.resolve(1), Promise.reject(new Error('RPC down')), Promise.resolve(3)];
			let next = 0;
			return create(() => reads[next++]!, ['test', keys++], { dropOnFailure });
		}

		it('empties the value when a read fails, keeps it empty while the retry runs, and fills it when one lands', async () => {
			const query = failing(true);
			await query.refresh();
			expect(query.current).toBe(1);

			await query.refresh();
			expect(query.current).toBe(null);
			expect(query.error?.message).toBe('RPC down');

			const retry = query.refresh();
			expect(query.current).toBe(null);
			await retry;
			expect(query.current).toBe(3);
			expect(query.error).toBe(null);
		});

		it('leaves the last value when it is off', async () => {
			const query = failing(false);
			await query.refresh();
			await query.refresh();

			expect(query.current).toBe(1);
			expect(query.error?.message).toBe('RPC down');
		});

		it('hands the next read the last value read, though a failure emptied it', async () => {
			const seen: (number | null)[] = [];
			const results = [
				() => Promise.resolve(1),
				() => Promise.reject(new Error('RPC down')),
				() => Promise.resolve(3)
			];
			const query = create<number>(
				(previous) => {
					seen.push(previous);
					return results.shift()!();
				},
				undefined,
				{ dropOnFailure: true }
			);
			await query.refresh();
			await query.refresh();
			expect(query.current).toBe(null);

			await query.refresh();

			expect(seen).toEqual([null, 1, 1]);
		});

		it('empties when it was read along with the value', async () => {
			const query = failing(true);
			await query.refresh();
			expect(query.updatedAt).not.toBe(null);

			await query.refresh();

			expect(query.current).toBe(null);
			expect(query.updatedAt).toBe(null);
		});
	});

	// A value read once a block re-renders nothing while the chain hasn't moved
	it('keeps the object it holds when a read again brings an equal one', async () => {
		const query = create(() => Promise.resolve({ debt: 5n, rows: [1, 2] }));
		await query.refresh();
		const held = query.current;

		await query.refresh();

		expect(query.current).toBe(held);
	});

	describe('forget', () => {
		it('forgets the value', async () => {
			const query = create(() => Promise.resolve(1));
			await query.refresh();

			query.forget();
			await vi.advanceTimersByTimeAsync(0);

			expect(query.current).toBe(null);
			expect(query.updatedAt).toBe(null);
		});

		it('forgets a failure', async () => {
			const query = create(() => Promise.reject(new Error('RPC down')));
			await query.refresh();
			expect(query.error?.message).toBe('RPC down');

			query.forget();
			await vi.advanceTimersByTimeAsync(0);

			expect(query.error).toBe(null);
		});

		it('stops reading again after a failure', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const read = vi.fn(() => Promise.reject(new Error('RPC down')));
			const query = create(read, undefined, { retry: true });
			await query.refresh();

			query.forget();
			await vi.advanceTimersByTimeAsync(retryDelay(1));

			expect(read).toHaveBeenCalledTimes(1);
		});

		// Its run of failures ended with it: the next is a first again
		it('logs the next failure after it, and retries it at the first delay', async () => {
			const read = vi.fn(() => Promise.reject(new Error('RPC down')));
			const query = create(read, undefined, { retry: true });
			await query.refresh();
			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(read).toHaveBeenCalledTimes(2);
			expect(errorSpy).toHaveBeenCalledTimes(1);

			query.forget();
			// A read takes time: a failure in the same millisecond is the same one
			await vi.advanceTimersByTimeAsync(1);
			await query.refresh();
			expect(errorSpy).toHaveBeenCalledTimes(2);

			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(read).toHaveBeenCalledTimes(4);
		});

		it('does not log the failure of a read it dropped', async () => {
			const gate = deferred<number>();
			const query = create(() => gate.promise);
			const pending = query.refresh();

			query.forget();
			gate.reject(new Error('RPC down'));
			await pending;
			await vi.advanceTimersByTimeAsync(0);

			expect(errorSpy).not.toHaveBeenCalled();
		});

		it('drops a read in progress, so it cannot bring the value back', async () => {
			const gate = deferred<number>();
			const query = create(() => gate.promise);
			const pending = query.refresh();

			query.forget();
			gate.resolve(1);
			await pending;
			await vi.advanceTimersByTimeAsync(0);

			expect(query.current).toBe(null);
		});

		it('leaves the values under other keys', async () => {
			const kept = create(() => Promise.resolve('kept'));
			const cleared = create(() => Promise.resolve('gone'));
			await kept.refresh();
			await cleared.refresh();

			cleared.forget();
			await vi.advanceTimersByTimeAsync(0);

			expect(kept.current).toBe('kept');
		});
	});

	// A value read for something, such as an account: what stood in for a
	// store's own latest-wins guard and its clear on a switch
	describe('a value read for an argument', () => {
		function createFor(read: (account: string) => Promise<string>, extra = {}) {
			return new Web3Query<string, string>({
				key: ['byAccount', keys++],
				argKey: (account) => account.toLowerCase(),
				read: (_previous, account) => read(account),
				label: 'read test value',
				...extra
			});
		}

		it("drops one argument's failure when another is read", async () => {
			const gate = deferred<string>();
			const query = createFor((account) =>
				account === 'A' ? Promise.reject(new Error('RPC down')) : gate.promise
			);
			await query.readFor('A');
			expect(query.error?.message).toBe('RPC down');

			const pending = query.readFor('B');
			expect(query.error).toBe(null);
			gate.resolve('value of B');
			await pending;
		});

		it('reads for the argument it is given, and holds that one only', async () => {
			const query = createFor((account) => Promise.resolve(`value of ${account}`));

			await query.readFor('A');
			expect(query.current).toBe('value of A');

			await query.readFor('B');
			expect(query.current).toBe('value of B');
		});

		it("shows nothing of the previous argument's while the next one is read", async () => {
			const gate = deferred<string>();
			const query = createFor((account) =>
				account === 'A' ? Promise.resolve('value of A') : gate.promise
			);
			await query.readFor('A');

			const pending = query.readFor('B');

			expect(query.current).toBe(null);
			gate.resolve('value of B');
			await pending;
			expect(query.current).toBe('value of B');
		});

		it('drops a slow read for the previous argument instead of showing it', async () => {
			const slow = deferred<string>();
			const query = createFor((account) => (account === 'A' ? slow.promise : Promise.resolve('b')));
			const first = query.readFor('A');
			await query.readFor('B');

			slow.resolve('late value of A');
			await first;
			await vi.advanceTimersByTimeAsync(0);

			expect(query.current).toBe('b');
		});

		it('hands the read the argument it was read for', async () => {
			const seen: string[] = [];
			const query = createFor((account) => {
				seen.push(account);
				return Promise.resolve('v');
			});

			await query.readFor('0xAbC');

			expect(seen).toEqual(['0xAbC']);
		});

		it('names the value by the argKey, so the same argument in another case is one value', async () => {
			let reads = 0;
			const query = createFor(() => Promise.resolve(`read ${++reads}`));
			await query.readFor('0xAbC');
			const cached = query.current;

			await query.readFor('0xabc');

			// The second fetch is a read of the same cached value, which it replaces
			expect(cached).toBe('read 1');
			expect(query.current).toBe('read 2');
			const read = queryClient
				.getQueryCache()
				.findAll({ queryKey: ['byAccount'] })
				.filter((entry) => entry.state.data !== undefined);
			expect(read).toHaveLength(1);
		});

		it('forgets the value of every argument', async () => {
			const query = createFor((account) => Promise.resolve(`value of ${account}`));
			await query.readFor('A');
			await query.readFor('B');

			query.forget();
			await vi.advanceTimersByTimeAsync(0);

			expect(query.current).toBe(null);
			const held = queryClient.getQueryCache().findAll({ queryKey: ['byAccount'] });
			expect(held.length).toBeGreaterThanOrEqual(2);
			expect(held.every((entry) => entry.state.data === undefined)).toBe(true);
		});

		// A store whose key begins with this one's is another store's value
		it('forgets its own arguments only, not a key that begins with its own', async () => {
			const base = `vault${keys++}`;
			const vault = new Web3Query<number, string>({
				label: 'read test value',
				key: [base],
				argKey: (account) => account,
				read: () => Promise.resolve(1)
			});
			const apy = create(() => Promise.resolve(5), [base, 'apy']);
			await vault.readFor('0xabc');
			await apy.refresh();

			vault.forget();
			await vi.advanceTimersByTimeAsync(0);

			expect(vault.current).toBe(null);
			expect(apy.current).toBe(5);
		});

		it('reads again for the same argument when its kind of data changes', async () => {
			let reads = 0;
			const query = createFor((account) => Promise.resolve(`${account} read ${++reads}`), {
				invalidatedBy: 'earn'
			});
			await query.readFor('A');

			await invalidate(['earn']);

			expect(query.current).toBe('A read 2');
		});

		// After an account change the store is cleared: a transaction before the
		// next account is fetched must not read the old one again
		it('reads nothing for the argument it forgot when its kind of data changes', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const query = createFor(read, { invalidatedBy: 'earn' });
			await query.readFor('A');
			query.forget();
			await vi.advanceTimersByTimeAsync(0);

			await invalidate(['earn']);

			expect(read).toHaveBeenCalledTimes(1);
			expect(query.current).toBe(null);
		});

		it('forgets which argument it was given: a refresh then reads nothing', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const query = createFor(read);
			await query.readFor('A');
			query.forget();

			await query.refresh();

			expect(read).toHaveBeenCalledTimes(1);
			expect(query.current).toBe(null);
		});

		it('reads nothing until it is given an argument', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const query = createFor(read);

			await query.refresh();

			expect(read).not.toHaveBeenCalled();
			expect(query.current).toBe(null);
		});

		it('polls nothing until it is given an argument', async () => {
			const read = vi.fn((account: string) => Promise.resolve(`value of ${account}`));
			const query = createFor(read);

			const stop = query.refreshEvery(1000);
			await vi.advanceTimersByTimeAsync(3000);
			expect(read).not.toHaveBeenCalled();

			await query.readFor('A');
			expect(read.mock.calls).toEqual([['A']]);
			stop();
		});

		it("hands the read the last value of its own argument, never another's", async () => {
			const seen: (string | null)[] = [];
			const query = new Web3Query<string, string>({
				key: ['byAccount', keys++],
				argKey: (account) => account,
				read: (previous, account) => {
					seen.push(previous);
					return Promise.resolve(`value of ${account}`);
				},
				label: 'read test value'
			});

			await query.readFor('A');
			await query.readFor('B');
			await query.readFor('A');

			expect(seen).toEqual([null, null, 'value of A']);
		});
	});

	describe('a key', () => {
		it('tells apart a bigint from the string that spells it', async () => {
			const a = create(() => Promise.resolve('a'), ['k', 1n]);
			const b = create(() => Promise.resolve('b'), ['k', '1']);

			await a.refresh();
			await b.refresh();

			expect([a.current, b.current]).toEqual(['a', 'b']);
		});

		it('is forgotten on its own: a key that begins with it is left', async () => {
			const long = create(() => Promise.resolve('long'), ['k', 1]);
			const short = create(() => Promise.resolve('short'), ['k']);
			await long.refresh();
			await short.refresh();

			short.forget();
			await vi.advanceTimersByTimeAsync(0);

			expect([short.current, long.current]).toEqual([null, 'long']);
		});

		it('is shared: a second store with it sees the value without reading again', async () => {
			const read = vi.fn(() => Promise.resolve(9));
			const a = create(read, ['shared']);
			const b = create(read, ['shared']);

			await a.refresh();
			const stop = b.refreshEvery(1000);

			expect(read).toHaveBeenCalledTimes(1);
			stop();
		});

		it('tells apart two keys that differ only in a bigint', async () => {
			const a = create(() => Promise.resolve('a'), ['k', 1n]);
			const b = create(() => Promise.resolve('b'), ['k', 2n]);

			await a.refresh();
			await b.refresh();

			expect([a.current, b.current]).toEqual(['a', 'b']);
		});
	});

	describe('refreshEvery', () => {
		// A page that keeps it fresh is asking for it, whatever was forgotten before
		it('is read again after a transaction while it is kept fresh, though forgotten', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read, undefined, { invalidatedBy: 'balances' });
			const stop = query.refreshEvery(60_000);
			await vi.advanceTimersByTimeAsync(0);
			query.forget();

			await invalidate(['balances']);
			await vi.advanceTimersByTimeAsync(0);

			expect(read).toHaveBeenCalledTimes(2);
			stop();
		});

		it('reads at once, then every interval', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read);

			const stop = query.refreshEvery(1000);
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
			const query = create(() => Promise.resolve(value));
			const stop = query.refreshEvery(1000);
			await vi.advanceTimersByTimeAsync(0);
			expect(query.current).toBe(1);

			value = 2;
			await vi.advanceTimersByTimeAsync(1000);

			expect(query.current).toBe(2);
			stop();
		});

		it('stops reading once stopped', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read);
			const stop = query.refreshEvery(1000);
			stop();

			await vi.advanceTimersByTimeAsync(5000);

			expect(read).toHaveBeenCalledTimes(1);
		});

		// A store is shared between components: one that stops must not stop
		// the polling another started
		it('polls at the shortest period it was asked for, and a stop ends only its own', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const query = create(read);
			const stopSlow = query.refreshEvery(30_000);
			const stopFast = query.refreshEvery(10_000);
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
			const query = create(read);
			const stop = query.refreshEvery(1000);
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
			const query = create(read);
			const stop = query.refreshEvery(1000);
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
