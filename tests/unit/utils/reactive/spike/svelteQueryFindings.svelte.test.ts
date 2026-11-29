// SPIKE: what @tanstack/svelte-query 6.4.3 does, on its own, where the
// adapter's run of DerivedResource's tests found it apart. Each test asserts
// what the library does, so each passes; the comment says why it matters here.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { createQuery } from '@tanstack/svelte-query';
import { queryClient } from '#lib/utils/reactive/cachedResource.svelte.js';
import QueryHost from './QueryHost.svelte';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const observers = (key: unknown[]) =>
	queryClient.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount() ?? 0;

let keys = 0;
const nextKey = () => ['spike', ++keys];

afterEach(() => {
	queryClient.clear();
	vi.useRealTimers();
});

describe('createQuery, outside a component (a store, or a model under $effect.root)', () => {
	// onDestroy throws outside a component and createQuery swallows it, and the
	// effects it sets up return no cleanup on their first run: the observer
	// stays subscribed, with its timers, after the root is destroyed
	it('stays subscribed, and keeps polling, once its root is destroyed', async () => {
		vi.useFakeTimers();
		const key = nextKey();
		const load = vi.fn(async () => 1);
		const destroy = $effect.root(() => {
			createQuery(
				() => ({ queryKey: key, queryFn: load, refetchInterval: 1_000, staleTime: 0 }),
				() => queryClient
			);
		});
		flushSync();
		await vi.advanceTimersByTimeAsync(0);
		destroy();

		expect(observers(key)).toBe(1);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(load.mock.calls.length).toBeGreaterThan(1);
	});
});

describe('createQuery, in a component', () => {
	it('unsubscribes, and stops polling, when the component is destroyed', async () => {
		vi.useFakeTimers();
		const key = nextKey();
		const load = vi.fn(async () => 1);
		const host = mount(QueryHost, { target: document.body, props: { queryKey: key, load } });
		flushSync();
		await vi.advanceTimersByTimeAsync(0);
		expect(observers(key)).toBe(1);
		unmount(host);

		expect(observers(key)).toBe(0);
		const calls = load.mock.calls.length;
		await vi.advanceTimersByTimeAsync(5_000);
		expect(load).toHaveBeenCalledTimes(calls);
	});
});

describe('tracked properties', () => {
	// query-core notifies an observer only when a property it has read changes.
	// svelte-query copies the result into $state only on a notification, so a
	// property read for the first time after it changed shows the old value,
	// until something that was read changes
	it('shows the old value of a property first read after it changed', async () => {
		const key = nextKey();
		let query!: ReturnType<typeof createQuery<number>>;
		const destroy = $effect.root(() => {
			query = createQuery(
				() => ({ queryKey: key, queryFn: async () => 7 }),
				() => queryClient
			);
		});
		flushSync();
		expect(query.error).toBeNull();
		await settle();

		expect(queryClient.getQueryData(key)).toBe(7);
		expect(query.data).toBeUndefined();
		destroy();
	});

	it("shows it when notifyOnChangeProps is 'all'", async () => {
		const key = nextKey();
		let query!: ReturnType<typeof createQuery<number>>;
		const destroy = $effect.root(() => {
			query = createQuery(
				() => ({ queryKey: key, queryFn: async () => 7, notifyOnChangeProps: 'all' }),
				() => queryClient
			);
		});
		flushSync();
		expect(query.error).toBeNull();
		await settle();

		expect(query.data).toBe(7);
		destroy();
	});
});

describe('a failure, read again', () => {
	// query-core resets a query that holds no value to 'pending' when it reads
	// it again: the error is gone while the read runs. DerivedResource keeps
	// `failed` through it (MatchedQuote's flash-loan veto, RedemptionSimulator),
	// and CachedResource keeps `lastFailure` for the same reason
	it('forgets the error while it reads again, when it never held a value', async () => {
		const key = nextKey();
		let fail = true;
		let query!: ReturnType<typeof createQuery<number>>;
		const destroy = $effect.root(() => {
			query = createQuery(
				() => ({
					queryKey: key,
					queryFn: () =>
						fail ? Promise.reject(new Error('rpc down')) : new Promise<number>(() => {}),
					retry: false,
					notifyOnChangeProps: 'all'
				}),
				() => queryClient
			);
		});
		flushSync();
		await settle();
		expect(query.isError).toBe(true);

		fail = false;
		void query.refetch();
		await settle();
		expect(query.isFetching).toBe(true);
		expect(query.isError).toBe(false);
		expect(query.error).toBeNull();
		destroy();
	});
});
