// A value read from a remote source (the chain, the subgraph) that a store
// keeps current: what `loading`, `error`, `lastUpdated`, a latest-wins guard
// and a `poll` interval were, written by hand in each store. The cache, the
// de-duplication of a read in flight and the timer are @tanstack/query-core's;
// this class turns its observer into the $state fields the stores expose.

import { untrack } from 'svelte';
import { invalidationCount, onInvalidate, type DataTag } from './invalidation.js';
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

// When the latest read of each key began, as a count of invalidations, and
// for what argument
const reads = new Map<string, { invalidations: number; arg: unknown }>();

/** Notes that a read of `queryKey` begins, for `arg` */
function beginRead(queryKey: QueryKey, arg: unknown): void {
	reads.set(hashKey(queryKey), { invalidations: invalidationCount(), arg });
}

/**
 * Whether the latest read of `queryKey` can answer an ask for `arg`: it began
 * after the latest transaction landed, for an argument with the same fields.
 * One that began before can't show what the transaction changed, and one for
 * another argument was asked a different question.
 */
function answers(queryKey: QueryKey, arg: unknown): boolean {
	const read = reads.get(hashKey(queryKey));
	return read !== undefined && read.invalidations === invalidationCount() && sameArg(read.arg, arg);
}

function sameArg(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	const fields = Object.entries(a);
	return (
		fields.length === Object.keys(b).length &&
		fields.every(([name, value]) => Object.is(value, (b as Record<string, unknown>)[name]))
	);
}

function readInProgress(queryKey: QueryKey): boolean {
	return queryClient.getQueryCache().get(hashKey(queryKey))?.state.fetchStatus === 'fetching';
}

/**
 * A read that callers share while it is in progress, as `CachedResource`'s
 * `fetch` does: once it has landed, the next caller reads again. A caller
 * after a transaction landed starts another, under a key of its own, and
 * leaves the read begun before it to the callers it has.
 */
export function readShared<T>(queryKey: QueryKey, read: () => Promise<T>): Promise<T> {
	return queryClient.fetchQuery({
		queryKey: [...queryKey, invalidationCount()],
		queryFn: read,
		staleTime: 0,
		// Kept only while in progress: nothing reads it from the cache
		gcTime: 0
	});
}

export interface CachedResourceOptions<T, A = void> {
	/** Names the value in the cache: stores that read the same key share one read */
	key: QueryKey;
	/**
	 * For a value that is read for something, such as an account: what names
	 * that in the key. The value of each is cached apart, `current` is the one
	 * `fetch` was last given, and a read that lands for another is kept for
	 * it, never shown as this one's. Nothing is read, or polled, until `fetch`
	 * names an argument.
	 */
	argKey?: (arg: A) => string;
	/**
	 * Reads the value, and throws when it can't. `previous` is the last value
	 * read for this key and argument, for a read that keeps a part of it when
	 * part of the read fails: the cached one, even when `dropOnFailure` has
	 * emptied `current`.
	 */
	read: (previous: T | null, arg: A) => Promise<T>;
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** The message of `error` when what was thrown is not an Error */
	fallbackMessage: string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), once the value has been asked for (`fetch`, `start`),
	 * a failed read included: what nobody has asked for since it was last
	 * cleared is not read because of a transaction.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `lastUpdated`) null, until a read
	 * lands, instead of the last value. Off, the last value stays.
	 */
	dropOnFailure?: boolean;
}

/**
 * Create it once, as a store's field. `fetch()` reads now, or joins the read
 * in progress when it began after the latest transaction landed (any other
 * is dropped for it, so only the newest one is applied), and `start(ms)`
 * also reads every `ms` while the tab is visible, and again on
 * return to it when the value is older than that. Each `start` is its own:
 * the value is polled at the shortest interval among them, and a stop ends
 * only its own. A failed read keeps the last value and sets `error`; a read
 * that lands after a newer one is ignored.
 */
export class CachedResource<T, A = void> {
	/** The last value read; null until one is */
	current = $state.raw<T | null>(null);
	loading = $state(false);
	/** Why the latest read failed; null while a read runs and after one succeeds */
	error = $state.raw<Error | null>(null);
	/** When `current` was read */
	lastUpdated = $state.raw<Date | null>(null);
	/** When the failure `error` reports happened; null while `error` is */
	failedAt = $state.raw<Date | null>(null);
	/**
	 * Why the latest read that settled failed, kept while the next one runs,
	 * unlike `error`: a polled value whose read keeps failing shows its failure
	 * between reads too. Null once a read lands, and for another argument.
	 */
	lastFailure = $state.raw<Error | null>(null);

	readonly #options: CachedResourceOptions<T, A>;
	readonly #observer: QueryObserver<T, Error, T, T, QueryKey>;
	// Each start() until its stop, with its interval
	readonly #starts = new Map<symbol, number>();
	// What `current` is the value for
	#arg: A | undefined = undefined;
	// Whether the value has been asked for since it was last cleared: only
	// such a value is read again because of a transaction
	#asked = false;
	// The failure last logged, so a failure is logged once however many
	// notifications carry it
	#loggedErrorAt = 0;

	constructor(options: CachedResourceOptions<T, A>) {
		this.#options = options;
		// Disabled until start(): a store that is only fetched on demand reads
		// when asked, and a subscribed observer would otherwise read at once
		this.#observer = new QueryObserver(queryClient, this.#queryOptions());
		// Kept for the life of the store, which is the life of the page
		this.#observer.subscribe((result) => this.#apply(result));
		if (options.invalidatedBy) {
			onInvalidate(options.invalidatedBy, () => (this.#asked ? this.fetch() : undefined));
		}
	}

	#queryKey(arg: A | undefined): QueryKey {
		const { key, argKey } = this.#options;
		return arg === undefined || !argKey ? key : [...key, argKey(arg)];
	}

	/** A keyed value that no fetch has named an argument for: there is nothing to read */
	#waitingForArg(): boolean {
		return this.#options.argKey !== undefined && this.#arg === undefined;
	}

	#queryOptions(): QueryObserverOptions<T, Error, T, T, QueryKey> {
		const queryKey = this.#queryKey(this.#arg);
		// The argument is this read's, whatever fetch is given after it. It is
		// undefined only for a value that takes none: a keyed one waits for it
		const arg = this.#arg as A;
		const intervals = [...this.#starts.values()];
		const interval = Math.min(...intervals);
		const polled = intervals.length > 0 && !this.#waitingForArg();
		return {
			queryKey,
			// From the cache, not `current`: the value of this key and argument,
			// however the observer's notifications are ordered
			queryFn: () => {
				beginRead(queryKey, arg);
				return this.#options.read(queryClient.getQueryData<T>(queryKey) ?? null, arg);
			},
			...(polled
				? { enabled: true, refetchInterval: interval, staleTime: interval }
				: { enabled: false, refetchInterval: false, staleTime: Infinity })
		};
	}

	#apply(result: QueryObserverResult<T, Error>) {
		// 'error' is the status until a read lands, a retry in progress included
		const dropped = this.#options.dropOnFailure && result.status === 'error';
		this.current = dropped ? null : (result.data ?? null);
		this.loading = result.isFetching;
		this.lastUpdated = !dropped && result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		const failure: unknown = result.error;
		// Set as a read settles, and kept while the next runs: query-core
		// clears the error of a value never read when it reads again. Another
		// argument's value, or one cleared, has settled no read yet: null
		if (!result.isFetching) {
			this.lastFailure = result.status === 'error' ? this.#asError(failure) : null;
		}
		if (result.isFetching || failure === null) {
			this.error = null;
			this.failedAt = null;
			return;
		}
		this.error = this.#asError(failure);
		this.failedAt = new Date(result.errorUpdatedAt);
		if (result.errorUpdatedAt !== this.#loggedErrorAt) {
			this.#loggedErrorAt = result.errorUpdatedAt;
			console.error(`Failed to ${this.#options.label}:`, failure);
		}
	}

	#asError(failure: unknown): Error {
		return failure instanceof Error ? failure : new Error(this.#options.fallbackMessage);
	}

	/**
	 * Reads now, or joins the read in progress when that one began after the
	 * latest transaction landed and for an argument with the same fields: a
	 * poll slower than its interval still lands. Any other read in progress is
	 * replaced. Resolves once the read has landed or failed; never rejects.
	 * `arg` names what is read for, when the value is keyed by one: `current`
	 * is then its value, and nothing of the previous one's. A keyed value that
	 * has not been given one reads nothing.
	 */
	async fetch(arg?: A): Promise<void> {
		// Untracked: a page calls this from an $effect, and the read it starts
		// takes `current`, which the effect would then re-run for each time a
		// value lands
		const asked = untrack(() => {
			if (arg !== undefined) this.#select(arg);
			if (this.#waitingForArg()) return null;
			this.#asked = true;
			const key = this.#queryKey(this.#arg);
			const join = readInProgress(key) && answers(key, this.#arg);
			return { key, arg: this.#arg, read: this.#observer.refetch({ cancelRefetch: !join }) };
		});
		if (!asked) return;
		await asked.read;
		// Before a value lands, query-core joins even a read it is told to
		// replace: once that one is in, read again, unless a fetch for
		// another argument has come since
		if (this.#arg === asked.arg && !answers(asked.key, asked.arg)) {
			await this.#observer.refetch({ cancelRefetch: false });
		}
	}

	#select(arg: A) {
		this.#arg = arg;
		this.#observer.setOptions(this.#queryOptions());
	}

	/**
	 * Forgets the value, and drops a read in progress, for everything that
	 * shares the key; for a keyed value, that of every argument, and which one
	 * was last given. A transaction reads nothing until it is asked for again.
	 */
	clear() {
		this.#asked = false;
		if (this.#options.argKey && this.#arg !== undefined) {
			this.#arg = undefined;
			untrack(() => this.#observer.setOptions(this.#queryOptions()));
		}
		const exact = !this.#options.argKey;
		for (const query of queryClient
			.getQueryCache()
			.findAll({ queryKey: this.#options.key, exact })) {
			query.reset();
		}
	}

	/**
	 * Reads now unless a fresh value is held, then every `intervalMs`, or at the
	 * shortest interval another start asked for. Returns the stop, which ends
	 * this start only; calling it again does nothing.
	 */
	start(intervalMs: number): () => void {
		const entry = Symbol('start');
		// Untracked, as fetch() is
		untrack(() => {
			this.#starts.set(entry, intervalMs);
			this.#asked = true;
			this.#observer.setOptions(this.#queryOptions());
		});
		return () => {
			if (!this.#starts.delete(entry)) return;
			untrack(() => this.#observer.setOptions(this.#queryOptions()));
		};
	}
}
