// SPIKE: Web3Query, the one way a value is read and kept: a store's value,
// fetched and polled, and a value derived from a component's inputs
// (`derivedQuery`). query-core holds the values by key and shares a read in
// progress among everything that asks for the same key; this decides when to
// read (when asked, on a poll or the block clock, after a transaction or a
// failure) and turns the observer into $state.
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
import { invalidationCount, onInvalidate, type DataTag } from './invalidation.js';
import { poll } from './poll.js';
import { everyBlock } from './blockClock.js';
import { BLOCK_TIME_MS, INPUT_DEBOUNCE_MS, retryDelay } from '../timing.js';

/** A key may hold strings, numbers, bigints, and arrays and objects of them */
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
interface Web3QuerySpec<T> {
	key: QueryKey;
	/** Reads the value; `previous` is the last one kept under this key */
	read: (previous: T | null) => Promise<T>;
	/**
	 * What the read is for, when one key can be asked different questions: a
	 * read in progress answers only an ask for an argument with the same fields
	 */
	arg?: unknown;
	/** Forget the value once nothing shows it: what was typed in, or quoted */
	forgetUnshown?: boolean;
}

export interface Web3QueryOptions<T, A = void> {
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** The message of `error` when what was thrown is not an Error; `Failed to <label>` by default */
	fallbackMessage?: string;
	/**
	 * For a store's value: the key it is kept under. Stores that read the same
	 * key share one read
	 */
	key?: QueryKey;
	/**
	 * For a store's value that is read for something, such as an account: what
	 * names that in the key. The value of each is cached apart, `current` is
	 * the one `fetch` was last given, and a read that lands for another is kept
	 * for it, never shown as this one's. Nothing is read, or polled, until
	 * `fetch` names an argument.
	 */
	argKey?: (arg: A) => string;
	/**
	 * For a store's value: reads it, and throws when it can't. `previous` is
	 * the last value read for this key and argument, for a read that keeps a
	 * part of it when part of the read fails: the cached one, even when
	 * `dropOnFailure` has emptied `current`.
	 */
	read?: (previous: T | null, arg: A) => Promise<T>;
	/**
	 * For a store's value: read again when a transaction changes any of these
	 * kinds of data (invalidation.ts), once it has been asked for (`fetch`,
	 * `start`), a failed read included; what nobody has asked for since it was
	 * last cleared is not read because of a transaction.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `lastUpdated`) null, until a read
	 * lands, instead of the last value. Off, the last value stays.
	 */
	dropOnFailure?: boolean;
	/** After a failure, read again at 5, 15 and 45 s, then every minute, until one lands */
	retry?: boolean;
	/** When the key changes, show the last value until the new key's lands or fails */
	keepWhileLoading?: boolean;
	/** An equal result keeps the old object (query-core's structural sharing); on by default */
	structuralSharing?: boolean;
	/** The inputs have moved on, and their read is on its way: a refresh waits for it */
	inputsMoved?: () => boolean;
}

const NONE = Symbol('none');

/**
 * Create a store's once, as its field, with `key` and `read`: `fetch()` reads
 * now, or joins the read in progress when it began after the latest
 * transaction landed (any other is cancelled for it, so only the newest one
 * is applied), and `start(ms)` also reads every `ms` while the tab is visible,
 * on each new block for `BLOCK_TIME_MS`. A failed read keeps the last value
 * and sets `error`. A component's value is `derivedQuery`'s.
 */
export class Web3Query<T, A = void> {
	/** The value of the key being read; null until one lands */
	current = $state.raw<T | null>(null);
	/** Why the latest read failed; null while a read runs and after one lands */
	error = $state.raw<Error | null>(null);
	/** When the failure `error` reports happened; null while `error` is */
	failedAt = $state.raw<Date | null>(null);
	/** The latest read that settled failed: kept while the next one runs */
	failed = $state(false);
	/**
	 * Why the latest read that settled failed, kept while the next one runs,
	 * unlike `error`: a value whose read keeps failing shows its failure
	 * between reads too. Null once a read lands, and for another key.
	 */
	lastFailure = $state.raw<Error | null>(null);
	/** When `current` was read */
	lastUpdated = $state.raw<Date | null>(null);
	#fetching = $state(false);
	// A read waits for the inputs to stop changing
	#waiting = $state(false);

	readonly #options: Web3QueryOptions<T, A>;
	readonly #observer: QueryObserver<T, unknown, T, T, QueryKey>;
	readonly #unsubscribe: () => void;
	#spec: Web3QuerySpec<T> | null = null;
	// What a keyed store value was last given
	#arg: A | undefined = undefined;
	// Whether the value has been asked for since it was last cleared: only
	// such a value is read again because of a transaction
	#asked = false;
	// The last value of the previous key, shown while the new one loads
	#carry: T | typeof NONE = NONE;
	readonly #starts = new Map<symbol, number>();
	#stopPolling: (() => void) | undefined;
	#stopRetry: (() => void) | undefined;
	#lastFailureAt = 0;
	#wait: ReturnType<typeof setTimeout> | undefined;

	constructor(options: Web3QueryOptions<T, A>) {
		this.#options = options;
		this.#observer = new QueryObserver<T, unknown, T, T, QueryKey>(queryClient, {
			queryKey: ['web3Query', 'nothing']
		});
		this.#unsubscribe = this.#observer.subscribe((result) => this.#apply(result));
		// A store value that takes no argument is read under its key from the start
		if (options.key && options.read && !options.argKey) this.select(this.#specFor(undefined as A));
		// For the life of the store, which is the life of the page
		if (options.invalidatedBy) {
			onInvalidate(options.invalidatedBy, () => (this.#asked ? this.fetch() : undefined));
		}
	}

	/** A read is in progress, or waits for the inputs to stop changing */
	get loading(): boolean {
		return this.#fetching || this.#waiting;
	}

	/** What is being read; null when nothing is */
	get spec(): Web3QuerySpec<T> | null {
		return this.#spec;
	}

	#specFor(arg: A): Web3QuerySpec<T> {
		const { key = [], argKey, read } = this.#options;
		return {
			key: argKey ? [...key, argKey(arg)] : key,
			arg,
			read: (previous) => read!(previous, arg)
		};
	}

	/**
	 * Read this from now on: its value, if held, shows at once, and nothing is
	 * read until asked. Null reads nothing and shows nothing. Says whether the
	 * key changed: the same key again is the same value.
	 */
	select(spec: Web3QuerySpec<T> | null): boolean {
		return untrack(() => {
			const previous = this.#spec;
			const sameKey =
				spec === null
					? previous === null
					: !!previous && hashKey(spec.key) === hashKey(previous.key);
			if (!sameKey) {
				this.#dropRetry();
				this.#stopWaiting();
				this.#carry =
					this.#options.keepWhileLoading && spec && this.current !== null ? this.current : NONE;
			}
			this.#spec = spec;
			this.#observer.setOptions(this.#observerOptions());
			if (!sameKey && previous) this.#leave(previous);
			return !sameKey;
		});
	}

	#observerOptions(): QueryObserverOptions<T, unknown, T, T, QueryKey> {
		const spec = this.#spec;
		if (!spec) return { queryKey: ['web3Query', 'nothing'] };
		return {
			queryKey: spec.key,
			queryFn: () => this.#run(spec),
			structuralSharing: this.#options.structuralSharing ?? true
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
			this.#fetching = false;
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
		this.#fetching = result.isFetching;
		this.lastUpdated = !dropped && result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		// Set as a read settles, and kept while the next runs: query-core forgets
		// the error of a value never read as soon as it reads it again
		if (!result.isFetching) {
			this.failed = result.status === 'error';
			this.lastFailure = this.failed ? this.#asError(result.error) : null;
		}
		if (result.isFetching || result.status !== 'error') {
			this.error = null;
			this.failedAt = null;
		} else {
			this.error = this.#asError(result.error);
			this.failedAt = new Date(result.errorUpdatedAt);
		}

		if (result.status === 'success' && !result.isFetching) this.#dropRetry();
		if (settledFailure && this.#options.retry && result.errorUpdatedAt !== this.#lastFailureAt) {
			this.#lastFailureAt = result.errorUpdatedAt;
			this.#retryAfter(this.#spec);
		}
	}

	#asError(failure: unknown): Error {
		return failure instanceof Error
			? failure
			: new Error(this.#options.fallbackMessage ?? `Failed to ${this.#options.label}`);
	}

	#retryAfter(spec: Web3QuerySpec<T>) {
		this.#dropRetry();
		const failures = reads.get(hashKey(spec.key))?.failures ?? 1;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			if (this.#spec === spec) void this.#read();
		}, retryDelay(failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}

	/**
	 * Reads now, or joins the read in progress when that one began after the
	 * latest transaction landed and for an argument with the same fields: a
	 * poll slower than its interval still lands. Any other read in progress is
	 * cancelled first, so what it brings is dropped. Resolves once the read
	 * has landed or failed; never rejects. `arg` names what a store's value is
	 * read for, when it takes one: `current` is then its value, and nothing of
	 * the previous one's. A keyed value that has not been given one reads
	 * nothing.
	 */
	async fetch(arg?: A): Promise<void> {
		// Untracked: a page calls this from an $effect, and the read it starts
		// takes `current`, which the effect would then re-run for each time a
		// value lands
		const asked = untrack(() => {
			if (arg !== undefined && this.#options.read) {
				this.#arg = arg;
				this.select(this.#specFor(arg));
			}
			if (!this.#spec) return false;
			this.#asked = true;
			return true;
		});
		if (asked) await this.#read();
	}

	/**
	 * Read again for what is read now: after a transaction, or on a poll. The
	 * value stays until the new one lands, and stays if the read fails. A read
	 * waiting for the inputs to stop changing, or for inputs that have just
	 * changed, answers it.
	 */
	refresh() {
		untrack(() => {
			if (!this.#spec || this.#waiting || this.#options.inputsMoved?.()) return;
			this.#asked = true;
			void this.#read();
		});
	}

	/** Read once `ms` have passed with no other key selected: a value read for what is typed */
	readAfter(ms: number) {
		this.#stopWaiting();
		this.#waiting = true;
		this.#wait = setTimeout(() => {
			this.#wait = undefined;
			this.#waiting = false;
			this.#asked = true;
			void this.#read();
		}, ms);
	}

	#stopWaiting() {
		clearTimeout(this.#wait);
		this.#wait = undefined;
		this.#waiting = false;
	}

	#read(): Promise<void> {
		// Untracked: called from an effect, the read would otherwise subscribe
		// it to whatever the read takes (a debt read inside the load, say)
		return untrack(() => this.#readNow());
	}

	async #readNow(): Promise<void> {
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
	 * Reads now unless a value younger than `intervalMs` is held, then every
	 * `intervalMs` while the tab is visible (on each new block for
	 * `BLOCK_TIME_MS`), or at the shortest interval another start asked for.
	 * Returns the stop, which ends this start only; calling it again does nothing.
	 */
	start(intervalMs: number): () => void {
		const entry = Symbol('start');
		untrack(() => {
			this.#asked = true;
			this.#starts.set(entry, intervalMs);
			this.#restartPolling(true);
		});
		return () => {
			if (!this.#starts.delete(entry)) return;
			untrack(() => this.#restartPolling(false));
		};
	}

	#restartPolling(readIfOld: boolean) {
		this.#stopPolling?.();
		this.#stopPolling = undefined;
		if (this.#starts.size === 0) return;
		const interval = Math.min(...this.#starts.values());
		// Once a block is on the block clock's beat, with everything else read once a block
		this.#stopPolling =
			interval === BLOCK_TIME_MS
				? everyBlock(() => void this.#read())
				: poll(() => void this.#read(), interval);
		const spec = this.#spec;
		if (!readIfOld || !spec) return;
		const updatedAt = queryClient.getQueryState(spec.key)?.dataUpdatedAt ?? 0;
		if (!updatedAt || Date.now() - updatedAt >= interval) void this.#read();
	}

	/**
	 * Forgets the value, and drops a read in progress, for everything that
	 * shares the key; for a keyed store value, that of every argument, and
	 * which one was last given. A transaction reads nothing until it is asked
	 * for again.
	 */
	clear() {
		this.#asked = false;
		if (this.#options.argKey && this.#arg !== undefined) {
			this.#arg = undefined;
			this.select(null);
		}
		const { key } = this.#options;
		if (!key) return;
		const exact = !this.#options.argKey;
		for (const query of queryClient.getQueryCache().findAll({ queryKey: key, exact })) {
			query.reset();
		}
	}

	#leave(spec: Web3QuerySpec<T>) {
		if (!spec.forgetUnshown) return;
		const query = queryClient.getQueryCache().get(hashKey(spec.key));
		if (!query || query.getObserversCount() > 0) return;
		queryClient.getQueryCache().remove(query);
		reads.delete(hashKey(spec.key));
	}

	/** Stops reading for good: polls, retries, the wait and the observer */
	destroy() {
		this.#dropRetry();
		this.#stopWaiting();
		this.#stopPolling?.();
		this.#stopPolling = undefined;
		this.#starts.clear();
		this.#unsubscribe();
		this.#observer.destroy();
		if (this.#spec) this.#leave(this.#spec);
	}
}

/** What a component's value is read for, named as a key, and how to read it */
export interface DerivedLoad<T> {
	key: QueryKey;
	read: () => Promise<T>;
}

export interface DerivedQueryOptions {
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** Wait for the inputs to stop changing (`INPUT_DEBOUNCE_MS`) before reading: a value read for what is typed */
	debounce?: boolean;
	/**
	 * Keep showing the last value while a read for new inputs is pending. Off
	 * by default, so a value is cleared as soon as the inputs it was read for
	 * change, and one account's balance is never shown against another's.
	 */
	keepWhileLoading?: boolean;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), for as long as the owner of this value lives. The
	 * value stays until the new one lands, as it does for refresh().
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * Forget a key's value once nothing shows it: a fee, a preview or a quote
	 * for what was typed in, which the next visit must not show as current.
	 * Off, the value stays for a visit back to the same inputs, which shows it
	 * at once while it is read again.
	 */
	forgetUnshown?: boolean;
}

/**
 * A value read for a component's inputs. Create during component
 * initialisation. `source` is tracked as a $derived is: it reads the inputs
 * and returns null (nothing to read: the value is null) or the key that
 * names them and the read. The same key again reads nothing, however the
 * objects it was worked out from were rebuilt (the loan, read once a block),
 * and every value with the key shares one read. A figure that moves on its
 * own (a debt accruing interest) is read inside the read, and `refresh()`,
 * from a poll, takes it again.
 *
 *     const fee = derivedQuery(
 *       () => (amount > 0n ? { key: ['fee', amount], read: () => predictFee(amount) } : null),
 *       { label: 'predict upfront fee', debounce: true }
 *     );
 *
 * A failed read clears the value unless one has already landed for these
 * inputs; `failed` and `lastFailure` stay through a read again of the same
 * inputs until it settles. It is read again after 5, 15 and 45 s, then every
 * minute, while the tab is visible, until one lands or the inputs change.
 */
export function derivedQuery<T>(
	source: () => DerivedLoad<T> | null,
	options: DerivedQueryOptions
): Web3Query<T> {
	const wanted = $derived.by(source);
	const keyOf = (load: DerivedLoad<T>): QueryKey => ['derived', ...load.key];
	const query: Web3Query<T> = new Web3Query<T>({
		label: options.label,
		retry: true,
		keepWhileLoading: options.keepWhileLoading,
		// The object the read returned, never an earlier equal one
		structuralSharing: false,
		// A refresh in the flush that changes the inputs waits for their read
		inputsMoved: () => {
			const next = wanted;
			const spec = query.spec;
			if (!next || !spec) return next !== null || spec !== null;
			return hashKey(keyOf(next)) !== hashKey(spec.key);
		}
	});

	$effect(() => () => query.destroy());

	$effect(() => {
		const load = wanted;
		const changed = query.select(
			load && { key: keyOf(load), read: () => load.read(), forgetUnshown: options.forgetUnshown }
		);
		// The same key again: what was read for it stands
		if (!load || !changed) return;
		if (options.debounce) query.readAfter(INPUT_DEBOUNCE_MS);
		else query.refresh();
	});

	const tags = options.invalidatedBy;
	if (tags) $effect(() => onInvalidate(tags, () => query.refresh()));
	return query;
}
