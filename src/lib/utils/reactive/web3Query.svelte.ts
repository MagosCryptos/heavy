// SPIKE: Web3Query, the one way a value is read and kept. query-core holds
// the values by key and shares a read in progress among everything that
// asks for the same key; this decides when to read (when asked, on a poll,
// after a failure) and turns the observer into $state. CachedResource and
// DerivedResource are its two faces: a store's value, fetched and polled,
// and a value derived from reactive inputs.
//
// query-core never reads on its own here: every query is disabled, and the
// timers are `poll`'s, which skip a hidden tab as the rest of the app does;
// what is read once a block is read on the block clock's beat (blockClock.ts).

import { untrack } from 'svelte';
import {
	QueryClient,
	QueryObserver,
	type QueryKey,
	type QueryObserverOptions,
	type QueryObserverResult
} from '@tanstack/query-core';
import { invalidationCount } from './invalidation.js';
import { poll } from './poll.js';
import { everyBlock } from './blockClock.js';
import { BLOCK_TIME_MS, retryDelay } from '../timing.js';

/** A key may hold strings, numbers, bigints and arrays of them */
export function hashKey(key: QueryKey): string {
	return JSON.stringify(key, (_name, value) => (typeof value === 'bigint' ? `${value}n` : value));
}

/**
 * One cache for the app. Nothing in it is read but when a Web3Query asks: a
 * failed read is not retried by query-core, nor paused offline (a failed
 * read is what raises the RPC-down banner), and a value is never collected.
 */
export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			queryKeyHashFn: hashKey,
			retry: false,
			networkMode: 'always',
			gcTime: Infinity,
			staleTime: Infinity,
			enabled: false,
			refetchOnWindowFocus: false,
			refetchOnReconnect: false
		}
	}
});

// The latest read of each key: which it is, when it began (as a count of
// invalidations), for what argument, and the failures in a row before it
interface Read {
	id: number;
	invalidations: number;
	arg: unknown;
	failures: number;
}
const reads = new Map<string, Read>();
let readIds = 0;

function sameArg(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	const fields = Object.entries(a);
	return (
		fields.length === Object.keys(b).length &&
		fields.every(([name, value]) => Object.is(value, (b as Record<string, unknown>)[name]))
	);
}

/**
 * A read that callers share while it is in progress: once it has landed, the
 * next caller reads again. A caller after a transaction landed starts
 * another, under a key of its own, and leaves the read begun before it to
 * the callers it has.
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

/** What is read: the key the value is kept under, and how to read it */
export interface Web3QuerySpec<T> {
	key: QueryKey;
	/** Reads the value; `previous` is the last one kept under this key */
	read: (previous: T | null) => Promise<T>;
	/**
	 * What the read is for, when one key can be asked different questions: a
	 * read in progress answers only an ask for an argument with the same fields
	 */
	arg?: unknown;
	/** No one else reads this key: forget its value once this stops showing it */
	private?: boolean;
	/** How long the value is kept once nothing shows it; for good by default */
	gcTime?: number;
}

interface Web3QueryOptions {
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** After a failure, read again at 5, 15 and 45 s, then every minute, until one lands */
	retry?: boolean;
	/** When the key changes, show the last value until the new key's lands or fails */
	keepWhileLoading?: boolean;
	/** A failed read empties `current` until one lands */
	dropOnFailure?: boolean;
	/** An equal result keeps the old object (query-core's structural sharing); on by default */
	structuralSharing?: boolean;
}

const NONE = Symbol('none');

export class Web3Query<T> {
	/** The value of the key being read; null until one lands */
	current = $state.raw<T | null>(null);
	/** A read of the key is in progress */
	loading = $state(false);
	/** Why the latest read failed; null while a read runs and after one lands */
	error = $state.raw<unknown>(null);
	/** When the failure `error` reports happened */
	failedAt = $state.raw<Date | null>(null);
	/** The latest read that settled failed: kept while the next one runs */
	failed = $state(false);
	/** Why it failed; null when it did not */
	lastFailure = $state.raw<unknown>(null);
	/** When `current` was read */
	lastUpdated = $state.raw<Date | null>(null);

	readonly #options: Web3QueryOptions;
	readonly #observer: QueryObserver<T, unknown, T, T, QueryKey>;
	readonly #unsubscribe: () => void;
	#spec: Web3QuerySpec<T> | null = null;
	// The last value of the previous key, shown while the new one loads
	#carry: T | typeof NONE = NONE;
	readonly #polls = new Map<symbol, number>();
	#stopPoll: (() => void) | undefined;
	#stopRetry: (() => void) | undefined;
	#lastFailureAt = 0;

	constructor(options: Web3QueryOptions) {
		this.#options = options;
		this.#observer = new QueryObserver<T, unknown, T, T, QueryKey>(queryClient, {
			queryKey: ['web3Query', 'nothing']
		});
		this.#unsubscribe = this.#observer.subscribe((result) => this.#apply(result));
	}

	/** What is being read; null when nothing is */
	get spec(): Web3QuerySpec<T> | null {
		return this.#spec;
	}

	/**
	 * Read this from now on: its value, if held, shows at once, and nothing is
	 * read until `read()` or a poll asks. Null reads nothing and shows nothing.
	 */
	select(spec: Web3QuerySpec<T> | null) {
		untrack(() => {
			const previous = this.#spec;
			const sameKey = spec && previous && hashKey(spec.key) === hashKey(previous.key);
			if (!sameKey) {
				this.#dropRetry();
				this.#carry =
					this.#options.keepWhileLoading && spec && this.current !== null ? this.current : NONE;
			}
			this.#spec = spec;
			this.#observer.setOptions(this.#observerOptions());
			if (!sameKey && previous) this.#leave(previous);
		});
	}

	#observerOptions(): QueryObserverOptions<T, unknown, T, T, QueryKey> {
		const spec = this.#spec;
		if (!spec) return { queryKey: ['web3Query', 'nothing'] };
		return {
			queryKey: spec.key,
			queryFn: () => this.#run(spec),
			structuralSharing: this.#options.structuralSharing ?? true,
			...(spec.gcTime === undefined ? {} : { gcTime: spec.gcTime })
		};
	}

	async #run(spec: Web3QuerySpec<T>): Promise<T> {
		const hash = hashKey(spec.key);
		const read = reads.get(hash) ?? { id: 0, invalidations: 0, arg: undefined, failures: 0 };
		reads.set(hash, read);
		const id = ++readIds;
		Object.assign(read, { id, invalidations: invalidationCount(), arg: spec.arg });
		const previous = queryClient.getQueryData<T>(spec.key) ?? null;
		try {
			// A read that throws as it starts (parseEther on partial input) fails here too
			const value = await spec.read(previous);
			if (read.id === id) read.failures = 0;
			return value;
		} catch (error) {
			// A read replaced since is not this key's failure
			if (read.id === id) {
				if (read.failures === 0) console.error(`Failed to ${this.#options.label}:`, error);
				read.failures++;
			}
			throw error;
		}
	}

	#apply(result: QueryObserverResult<T, unknown>) {
		if (!this.#spec) {
			this.current = null;
			this.loading = false;
			this.error = null;
			this.failedAt = null;
			this.failed = false;
			this.lastFailure = null;
			this.lastUpdated = null;
			return;
		}
		const settledFailure = !result.isFetching && result.status === 'error';
		if (result.data !== undefined || settledFailure) this.#carry = NONE;
		const dropped = this.#options.dropOnFailure && result.status === 'error';
		const value = result.data ?? (this.#carry === NONE ? null : this.#carry);
		this.current = dropped ? null : value;
		this.loading = result.isFetching;
		this.lastUpdated = !dropped && result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		// Set as a read settles, and kept while the next runs: query-core forgets
		// the error of a value never read as soon as it reads it again
		if (!result.isFetching) {
			this.failed = result.status === 'error';
			this.lastFailure = this.failed ? result.error : null;
		}
		if (result.isFetching || result.status !== 'error') {
			this.error = null;
			this.failedAt = null;
		} else {
			this.error = result.error;
			this.failedAt = new Date(result.errorUpdatedAt);
		}

		if (result.status === 'success' && !result.isFetching) this.#dropRetry();
		if (settledFailure && this.#options.retry && result.errorUpdatedAt !== this.#lastFailureAt) {
			this.#lastFailureAt = result.errorUpdatedAt;
			this.#retryAfter(this.#spec);
		}
	}

	#retryAfter(spec: Web3QuerySpec<T>) {
		this.#dropRetry();
		const failures = reads.get(hashKey(spec.key))?.failures ?? 1;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			if (this.#spec === spec) void this.read();
		}, retryDelay(failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}

	/**
	 * Reads now, or joins the read of the key in progress when that one began
	 * after the latest transaction landed and for an argument with the same
	 * fields. Any other read in progress is cancelled first, so what it brings
	 * is dropped. Resolves once the read has landed or failed; never rejects.
	 */
	read(): Promise<void> {
		// Untracked: called from an effect, the read would otherwise subscribe
		// it to whatever the read takes (a debt read inside the load, say)
		return untrack(() => this.#read());
	}

	async #read(): Promise<void> {
		const spec = this.#spec;
		if (!spec) return;
		const hash = hashKey(spec.key);
		const inProgress = queryClient.getQueryCache().get(hash)?.state.fetchStatus === 'fetching';
		if (inProgress) {
			const read = reads.get(hash);
			const answers =
				read !== undefined &&
				read.invalidations === invalidationCount() &&
				sameArg(read.arg, spec.arg);
			if (!answers) {
				// Marked at once: the cancel settles later than its failure can
				if (read) read.id = ++readIds;
				await queryClient.cancelQueries({ queryKey: spec.key, exact: true });
				if (this.#spec !== spec) return;
			}
		}
		await this.#observer.refetch({ cancelRefetch: false });
	}

	/**
	 * Reads every `intervalMs` while the tab is visible, and now unless a value
	 * younger than that is held. Each poll is its own: the key is read at the
	 * shortest interval among them, and a stop ends only its own.
	 */
	poll(intervalMs: number): () => void {
		const entry = Symbol('poll');
		untrack(() => {
			this.#polls.set(entry, intervalMs);
			this.#restartPoll(true);
		});
		return () => {
			if (!this.#polls.delete(entry)) return;
			untrack(() => this.#restartPoll(false));
		};
	}

	#restartPoll(readIfOld: boolean) {
		this.#stopPoll?.();
		this.#stopPoll = undefined;
		if (this.#polls.size === 0) return;
		const interval = Math.min(...this.#polls.values());
		// Once a block is on the block clock's beat, with everything else read once a block
		this.#stopPoll =
			interval === BLOCK_TIME_MS
				? everyBlock(() => void this.read())
				: poll(() => void this.read(), interval);
		const spec = this.#spec;
		if (!readIfOld || !spec) return;
		const updatedAt = queryClient.getQueryState(spec.key)?.dataUpdatedAt ?? 0;
		if (!updatedAt || Date.now() - updatedAt >= interval) void this.read();
	}

	#leave(spec: Web3QuerySpec<T>) {
		if (!spec.private) return;
		const query = queryClient.getQueryCache().get(hashKey(spec.key));
		if (!query || query.getObserversCount() > 0) return;
		queryClient.getQueryCache().remove(query);
		reads.delete(hashKey(spec.key));
	}

	/** Stops reading for good: polls, retries and the observer */
	destroy() {
		this.#dropRetry();
		this.#stopPoll?.();
		this.#stopPoll = undefined;
		this.#polls.clear();
		this.#unsubscribe();
		this.#observer.destroy();
		if (this.#spec) this.#leave(this.#spec);
	}
}
