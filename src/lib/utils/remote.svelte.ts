// A value read from a remote source (the chain, the subgraph) that a store
// keeps current: what `loading`, `error`, `lastUpdated`, a latest-wins guard
// and a `poll` interval were, written by hand in each store. The cache, the
// de-duplication of a read in flight and the timer are @tanstack/query-core's;
// this class turns its observer into the $state fields the stores expose.

import { untrack } from 'svelte';
import { onInvalidate, type DataTag } from './invalidation.js';
import {
	QueryClient,
	QueryObserver,
	type QueryKey,
	type QueryObserverOptions,
	type QueryObserverResult
} from '@tanstack/query-core';

/** A key may hold strings, numbers, bigints and arrays of them */
function hashKey(key: QueryKey): string {
	return JSON.stringify(key, (_name, value) => (typeof value === 'bigint' ? `${value}n` : value));
}

/**
 * One cache for the app. A read that fails is not retried (the next poll is
 * the retry), and is attempted offline too: a failed read is what raises the
 * RPC-down banner, and query-core's default would pause it instead. A value
 * is never collected, and is fresh until a store starts polling it.
 */
export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			queryKeyHashFn: hashKey,
			retry: false,
			networkMode: 'always',
			gcTime: Infinity,
			staleTime: Infinity,
			refetchOnReconnect: false
		}
	}
});

// Without this the client doesn't listen for the tab becoming visible, so a
// value that went stale while it was hidden would wait for the next interval
queryClient.mount();

export interface RemoteOptions<T, A = void> {
	/** Names the value in the cache: stores that read the same key share one read */
	key: QueryKey;
	/**
	 * For a value that is read for something, such as an account: what names
	 * that in the key. The value of each is cached apart, `current` is the one
	 * `fetch` was last given, and a read that lands for another is kept for
	 * it, never shown as this one's.
	 */
	argKey?: (arg: A) => string;
	/**
	 * Reads the value, and throws when it can't. `previous` is the last value
	 * read, for a read that keeps a part of it when part of the read fails.
	 */
	read: (previous: T | null, arg: A) => Promise<T>;
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** The message of `error` when what was thrown is not an Error */
	fallbackMessage: string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), if a value has been read: what nobody has asked for is
	 * not read because of a transaction.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` null, until a read lands, instead of the
	 * last value. Off, the last value stays.
	 */
	dropOnFailure?: boolean;
}

/**
 * Create it once, as a store's field. `fetch()` reads now (the read in
 * progress is dropped for it, so only the newest one is applied) and
 * `start(ms)` also reads every `ms` while the tab is visible, and again on
 * return to it when the value is older than that. A failed read keeps the
 * last value and sets `error`; a read that lands after a newer one is ignored.
 */
export class Remote<T, A = void> {
	/** The last value read; null until one is */
	current = $state.raw<T | null>(null);
	loading = $state(false);
	/** Why the latest read failed; null while a read runs and after one succeeds */
	error = $state.raw<Error | null>(null);
	/** When `current` was read */
	lastUpdated = $state.raw<Date | null>(null);
	/** When the failure `error` reports happened; null while `error` is */
	failedAt = $state.raw<Date | null>(null);

	readonly #options: RemoteOptions<T, A>;
	readonly #observer: QueryObserver<T, Error, T, T, QueryKey>;
	// What the observer was last given besides the key: start() changes it
	#schedule: Partial<QueryObserverOptions<T, Error, T, T, QueryKey>> = { enabled: false };
	// What `current` is the value for
	#arg: A | undefined = undefined;
	// The failure last logged, so a failure is logged once however many
	// notifications carry it
	#loggedErrorAt = 0;

	constructor(options: RemoteOptions<T, A>) {
		this.#options = options;
		// Disabled until start(): a store that is only fetched on demand reads
		// when asked, and a subscribed observer would otherwise read at once
		this.#observer = new QueryObserver(queryClient, this.#queryOptions());
		// Kept for the life of the store, which is the life of the page
		this.#observer.subscribe((result) => this.#apply(result));
		if (options.invalidatedBy) {
			onInvalidate(options.invalidatedBy, () => (this.current === null ? undefined : this.fetch()));
		}
	}

	#queryKey(arg: A | undefined): QueryKey {
		const { key, argKey } = this.#options;
		return arg === undefined || !argKey ? key : [...key, argKey(arg)];
	}

	#queryOptions(schedule = this.#schedule): QueryObserverOptions<T, Error, T, T, QueryKey> {
		// The argument is this read's, whatever fetch is given after it
		const arg = this.#arg as A;
		return {
			queryKey: this.#queryKey(this.#arg),
			queryFn: () => this.#options.read(this.current, arg),
			...schedule
		};
	}

	#apply(result: QueryObserverResult<T, Error>) {
		// 'error' is the status until a read lands, a retry in progress included
		const dropped = this.#options.dropOnFailure && result.status === 'error';
		this.current = dropped ? null : (result.data ?? null);
		this.loading = result.isFetching;
		this.lastUpdated = result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		const failure: unknown = result.error;
		if (result.isFetching || failure === null) {
			this.error = null;
			this.failedAt = null;
			return;
		}
		this.error = failure instanceof Error ? failure : new Error(this.#options.fallbackMessage);
		this.failedAt = new Date(result.errorUpdatedAt);
		if (result.errorUpdatedAt !== this.#loggedErrorAt) {
			this.#loggedErrorAt = result.errorUpdatedAt;
			console.error(`Failed to ${this.#options.label}:`, failure);
		}
	}

	/**
	 * Reads now. Resolves once the read has landed or failed; never rejects.
	 * `arg` names what is read for, when the value is keyed by one: `current`
	 * is then its value, and nothing of the previous one's.
	 */
	async fetch(arg?: A): Promise<void> {
		if (typeof window === 'undefined') return;
		// Untracked: a page calls this from an $effect, and the read it starts
		// takes `current`, which the effect would then re-run for each time a
		// value lands
		await untrack(() => {
			if (arg !== undefined) this.#select(arg);
			return this.#observer.refetch();
		});
	}

	#select(arg: A) {
		this.#arg = arg;
		this.#observer.setOptions(this.#queryOptions());
	}

	/**
	 * Forgets the value, and drops a read in progress, for everything that
	 * shares the key; for a keyed value, that of every argument
	 */
	clear() {
		const exact = !this.#options.argKey;
		for (const query of queryClient
			.getQueryCache()
			.findAll({ queryKey: this.#options.key, exact })) {
			query.reset();
		}
	}

	/** Reads now unless a fresh value is held, then every `intervalMs`. Returns the stop. */
	start(intervalMs: number): () => void {
		if (typeof window === 'undefined') return () => {};
		// Untracked, as fetch() is
		untrack(() => {
			this.#schedule = { enabled: true, refetchInterval: intervalMs, staleTime: intervalMs };
			this.#observer.setOptions(this.#queryOptions());
		});
		return () => {
			this.#schedule = { enabled: false, refetchInterval: false, staleTime: Infinity };
			this.#observer.setOptions(this.#queryOptions());
		};
	}
}
