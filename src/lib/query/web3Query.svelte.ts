// What every value read from the chain, the subgraph or an API is: a
// Web3Query. The cache keeps the value by key (cache.ts); this decides when
// to read it, by one set of rules, and holds it in $state. What it is given
// says how it reads:
//
// - a `key` and a `read`: a value asked for, as a store holds one for the
//   life of the page. It reads when asked (`refresh`, `readFor`), at a period
//   while a page wants it fresh (`refreshEvery`), and after a transaction
//   that changes it once it has been asked for; `forget` empties it.
// - a `source`: a value read for a component's inputs, made while the
//   component initialises and gone with it. It reads whenever the inputs
//   name another key, and after a transaction that changes it.
//
// The rules:
// - Join or replace: a read in progress answers an ask only when it began
//   after the latest transaction landed, for the same input; any other is
//   cancelled and read again, so only the newest is applied. This holds
//   whether or not a value is held, which query-core's own `cancelRefetch`
//   doesn't: with none held, it joins.
// - One failure flag: `error` is the failure of the latest read that
//   settled, kept while the next one runs. A run of failures is logged once.
// - A retry reads a failure again at `retryDelay` (5, 15, 45 s, then every
//   minute), while the tab is visible, until a read lands.
// - The timers are poll's (utils/poll.ts), which skip a hidden tab as
//   everything else does.

import { untrack } from 'svelte';
import {
	QueryObserver,
	type QueryKey,
	type QueryObserverOptions,
	type QueryObserverResult
} from '@tanstack/query-core';
import { hashKey, queryClient } from './cache.js';
import { invalidationCount, onInvalidate, type DataTag } from './invalidation.js';
import { everyBlock } from './blockClock.svelte.js';
import { poll } from '#lib/utils/poll.js';
import { BLOCK_TIME_MS, INPUT_DEBOUNCE_MS, retryDelay } from '#lib/utils/timing.js';

/** What a component's value is read for, named as a key, and how to read it */
export interface KeyedRead<T> {
	key: QueryKey;
	read: () => Promise<T>;
}

interface Shared {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts): a value asked for once it has been (`refresh`,
	 * `readFor`), a failed read included, or while a page keeps it fresh
	 * (`refreshEvery`), and a value for inputs for as long as its component
	 * lives. The value stays until the
	 * new one lands.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * After a failure, read again at 5, 15 and 45 s, then every minute, until
	 * one lands. On by default for a value for inputs, which nothing else
	 * reads again; off for a value asked for, which whoever asks reads again
	 * (and a store that reads in sequence must not see one step read alone).
	 */
	retry?: boolean;
}

/** A value asked for under a key, as a store holds one */
export interface KeyOptions<T, A> extends Shared {
	/** The key the value is kept under: stores that read the same key share one read */
	key: QueryKey;
	/**
	 * Reads the value, and throws when it can't. `previous` is the last value
	 * read for this key and argument, for a read that keeps a part of it when
	 * part of the read fails: the cached one, even when `dropOnFailure` has
	 * emptied `current`.
	 */
	read: (previous: T | null, arg: A) => Promise<T>;
	/**
	 * For a value read for something, such as an account: what names it in the
	 * key, as its last element (`{ arg }`). The value of each is kept apart, `current` is the one `readFor` was
	 * last given, and a read that lands for another is kept for it, never shown
	 * as this one's. Nothing is read, or kept fresh, until `readFor` names one.
	 * Without it, one key is asked changing questions (the rows a check is
	 * for), and a read in progress answers only an argument of the same fields.
	 */
	argKey?: (arg: A) => string;
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `updatedAt`) null until a read lands,
	 * instead of the last value
	 */
	dropOnFailure?: boolean;
	source?: never;
}

/** A value read for a component's inputs */
export interface SourceOptions<T> extends Shared {
	/**
	 * Tracked as a $derived is: reads the inputs and returns null (nothing to
	 * read: the value is null) or the key that names them and the read. The
	 * same key again reads nothing, however the objects it was worked out
	 * from were rebuilt (the loan, read once a block), and every value with
	 * the key shares one read. A figure that moves on its own (a debt accruing
	 * interest) is read inside the read, and a refresh takes it again.
	 */
	source: () => KeyedRead<T> | null;
	/** Wait for the inputs to stop changing (`INPUT_DEBOUNCE_MS`) before reading: a value read for what is typed */
	debounce?: boolean;
	/**
	 * Keep showing the last value while a read for new inputs is pending. Off
	 * by default, so a value is cleared as soon as the inputs it was read for
	 * change, and one account's balance is never shown against another's.
	 */
	keepWhileLoading?: boolean;
	/**
	 * Forget a key's value once nothing shows it: a fee, a preview or a quote
	 * for what was typed in, which the next visit must not show as current.
	 * Off, the value stays for a visit back to the same inputs, which shows it
	 * at once while it is read again.
	 */
	forgetUnshown?: boolean;
	key?: never;
}

type Web3QueryOptions<T, A> = KeyOptions<T, A> | SourceOptions<T>;

// What is read: the key the value is kept under, how to read it, what it is
// asked, and whether to forget it once nothing shows it
interface Target<T> {
	key: QueryKey;
	read: (previous: T | null) => Promise<T>;
	input?: unknown;
	forgetUnshown?: boolean;
}

// The latest read of each key: which it is, when it began (as a count of
// invalidations), for what input, and the failures in a row before it
interface Read {
	id: number;
	invalidations: number;
	input: unknown;
	failures: number;
}
const reads = new Map<string, Read>();
let readIds = 0;

function sameInput(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	const fields = Object.entries(a);
	return (
		fields.length === Object.keys(b).length &&
		fields.every(([name, value]) => Object.is(value, (b as Record<string, unknown>)[name]))
	);
}

function isArgument(element: unknown): boolean {
	return typeof element === 'object' && element !== null && 'arg' in element;
}

const NOTHING: QueryKey = ['web3Query', 'nothing'];
const NONE = Symbol('none');

/**
 * A value read from the chain, the subgraph or an API. Given a `key` and a
 * `read`, make it once, as a store's field; given a `source`, make it while a
 * component initialises.
 *
 *     #pools = new Web3Query({ label: 'fetch pool stats', key: ['pools'], read: readPools });
 *     const fee = new Web3Query({
 *       label: 'predict upfront fee',
 *       debounce: true,
 *       source: () => (amount > 0n ? { key: ['fee', amount], read: () => predictFee(amount) } : null)
 *     });
 *
 * A failed read keeps the last value read for that key, and sets `error`.
 */
export class Web3Query<T, A = never> {
	/** The value of the key being read; null until one lands */
	current = $state.raw<T | null>(null);
	/**
	 * Why the latest read that settled failed, kept while the next one runs,
	 * so a value whose read keeps failing shows its failure between reads too.
	 * Null once a read lands, and for another key.
	 */
	error = $state.raw<Error | null>(null);
	/** When `current` was read */
	updatedAt = $state.raw<Date | null>(null);
	#fetching = $state(false);
	// A read waits for the inputs to stop changing
	#waiting = $state(false);

	readonly #options: Web3QueryOptions<T, A>;
	readonly #wanted = $derived.by(() => this.#options.source?.() ?? null);
	readonly #observer: QueryObserver<T, unknown, T, T, QueryKey>;
	readonly #unsubscribe: () => void;
	#target: Target<T> | null = null;
	// Asked for since it was last forgotten: only such a value is read again
	// because of a transaction
	#asked = false;
	// The last value of the previous key, shown while the new one loads
	#carry: T | typeof NONE = NONE;
	// The period each `refreshEvery` asked for, until its stop
	readonly #periods = new Map<symbol, number>();
	#stopPolling: (() => void) | undefined;
	#stopRetry: (() => void) | undefined;
	// The failure a retry was set for: each is retried once
	#retriedFailureAt = 0;
	#wait: ReturnType<typeof setTimeout> | undefined;

	constructor(options: Web3QueryOptions<T, A>) {
		this.#options = options;
		this.#observer = new QueryObserver<T, unknown, T, T, QueryKey>(queryClient, {
			queryKey: NOTHING
		});
		this.#unsubscribe = this.#observer.subscribe((result) => this.#apply(result));
		const tags = options.invalidatedBy;
		if (options.source !== undefined) {
			$effect(() => () => this.#destroy());
			$effect(() => void this.#follow(this.#wanted));
			if (tags) $effect(() => onInvalidate(tags, () => this.refresh()));
			return;
		}
		// A value that takes no argument is read under its key from the start
		if (!options.argKey) this.#select(this.#targetFor(undefined as A));
		// For the life of the store, which is the life of the page. A page that
		// keeps it fresh is asking for it, whatever was forgotten before
		if (tags) {
			onInvalidate(tags, () =>
				this.#asked || this.#periods.size > 0 ? this.refresh() : undefined
			);
		}
	}

	/** A read is in progress, or waits for the inputs to stop changing */
	get loading(): boolean {
		return this.#fetching || this.#waiting;
	}

	/**
	 * Bring the value up to date: read now, or join the read in progress when
	 * it began after the latest transaction landed and for the same input.
	 * The value stays until the new one lands, and stays if the read fails.
	 * Resolves once the read has landed or failed; never rejects. A value for
	 * inputs follows any that changed in this flush first, so a refresh never
	 * reads what they were, and a read that waits for typing to stop answers
	 * it. A value read for an argument reads nothing until `readFor` has named
	 * one. Untracked, so a page that calls it from an $effect isn't run again
	 * each time a value lands.
	 */
	refresh(): Promise<void> {
		return untrack(() => {
			if (this.#options.source !== undefined) {
				if (this.#follow(this.#wanted) || this.#waiting) return Promise.resolve();
			}
			if (this.#target) this.#asked = true;
			return this.#read();
		});
	}

	/**
	 * Read the value for `arg` (an account; the rows a check is for), which
	 * `current` shows from now on: with an `argKey`, nothing of the one before.
	 * A read in progress for the same answers it, as for `refresh`.
	 */
	readFor(arg: A): Promise<void> {
		untrack(() => this.#select(this.#targetFor(arg)));
		return this.refresh();
	}

	/**
	 * Keeps the value fresh: reads now unless a value younger than `intervalMs`
	 * is held, then every `intervalMs` while the tab is visible (on the block
	 * clock's beat for `BLOCK_TIME_MS`), or at the shortest period another
	 * call asked for. Returns the stop, which ends this call's period only;
	 * calling it again does nothing.
	 */
	refreshEvery(intervalMs: number): () => void {
		const entry = Symbol('period');
		untrack(() => {
			this.#asked = true;
			this.#periods.set(entry, intervalMs);
			this.#restartPolling(true);
		});
		return () => {
			if (!this.#periods.delete(entry)) return;
			untrack(() => this.#restartPolling(false));
		};
	}

	/**
	 * Forgets the value, and drops a read in progress, for everything that
	 * shares the key; for a value read for an argument, that of every
	 * argument, and which one was last given. A transaction reads nothing
	 * until it is asked for again.
	 */
	forget() {
		this.#asked = false;
		const options = this.#options;
		const key = options.source === undefined ? options.key : this.#target?.key;
		if (!key) return;
		const everyArgument = options.source === undefined && !!options.argKey;
		if (everyArgument) this.#select(null);
		// Its arguments' keys are its own plus `{ arg }`, which no store's key
		// holds: one whose key merely begins with this one's is left alone
		const own = (queryKey: QueryKey) =>
			!everyArgument || (queryKey.length === key.length + 1 && isArgument(queryKey.at(-1)));
		const cache = queryClient.getQueryCache();
		for (const query of cache.findAll({ queryKey: key, exact: !everyArgument })) {
			if (own(query.queryKey)) query.reset();
		}
	}

	#targetFor(arg: A): Target<T> | null {
		const options = this.#options;
		if (options.source !== undefined) return null;
		const { key, argKey, read } = options;
		return {
			key: argKey ? [...key, { arg: argKey(arg) }] : key,
			input: arg,
			read: (previous) => read(previous, arg)
		};
	}

	// Reads what the inputs name from now on, and on a new key reads it, or
	// waits for typing to stop. Says whether the key changed
	#follow(wanted: KeyedRead<T> | null): boolean {
		const options = this.#options;
		if (options.source === undefined) return false;
		const changed = this.#select(
			wanted && {
				key: ['derived', ...wanted.key],
				read: () => wanted.read(),
				forgetUnshown: options.forgetUnshown
			}
		);
		if (wanted && changed) {
			if (options.debounce) this.#readAfter(INPUT_DEBOUNCE_MS);
			else void this.#read();
		}
		return changed;
	}

	// Read this from now on: its value, if held, shows at once, and nothing is
	// read until asked. Null reads nothing and shows nothing. Says whether the
	// key changed: the same key again is the same value
	#select(target: Target<T> | null): boolean {
		return untrack(() => {
			const previous = this.#target;
			const sameKey =
				target === null
					? previous === null
					: !!previous && hashKey(target.key) === hashKey(previous.key);
			if (!sameKey) {
				this.#dropRetry();
				this.#stopWaiting();
				const options = this.#options;
				const keep = options.source !== undefined && options.keepWhileLoading;
				this.#carry = keep && target && this.current !== null ? this.current : NONE;
			}
			this.#target = target;
			this.#observer.setOptions(this.#observerOptions());
			if (!sameKey && previous) this.#leave(previous);
			return !sameKey;
		});
	}

	#observerOptions(): QueryObserverOptions<T, unknown, T, T, QueryKey> {
		const target = this.#target;
		if (!target) return { queryKey: NOTHING };
		return {
			queryKey: target.key,
			queryFn: () => this.#run(target),
			// A value for inputs is the object its read returned, never an earlier
			// equal one: a quote set aside is told from a fresh one by identity
			structuralSharing: this.#options.source === undefined
		};
	}

	// Join or replace, as `refresh` says; untracked, so an effect that calls it
	// subscribes to nothing the read takes (a debt read inside the read, say)
	#read(): Promise<void> {
		return untrack(() => this.#readNow());
	}

	async #readNow(): Promise<void> {
		const target = this.#target;
		if (!target) return;
		const hash = hashKey(target.key);
		const inProgress = queryClient.getQueryCache().get(hash)?.state.fetchStatus === 'fetching';
		if (inProgress) {
			const read = reads.get(hash);
			const answers =
				read !== undefined &&
				read.invalidations === invalidationCount() &&
				sameInput(read.input, target.input);
			if (!answers) {
				// Marked at once: the cancel settles later than its failure can
				if (read) read.id = ++readIds;
				await queryClient.cancelQueries({ queryKey: target.key, exact: true });
				if (this.#target !== target) return;
			}
		}
		await this.#observer.refetch({ cancelRefetch: false });
	}

	async #run(target: Target<T>): Promise<T> {
		const hash = hashKey(target.key);
		const read = reads.get(hash) ?? { id: 0, invalidations: 0, input: undefined, failures: 0 };
		reads.set(hash, read);
		const id = ++readIds;
		Object.assign(read, { id, invalidations: invalidationCount(), input: target.input });
		const previous = queryClient.getQueryData<T>(target.key) ?? null;
		try {
			// A read that throws as it starts (parseEther on partial input) fails here too
			const value = await target.read(previous);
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
		if (!this.#target) {
			this.current = null;
			this.#fetching = false;
			this.error = null;
			this.updatedAt = null;
			return;
		}
		const options = this.#options;
		const settledFailure = !result.isFetching && result.status === 'error';
		if (result.data !== undefined || settledFailure) this.#carry = NONE;
		const dropped =
			options.source === undefined && options.dropOnFailure && result.status === 'error';
		const value = result.data ?? (this.#carry === NONE ? null : this.#carry);
		this.current = dropped ? null : value;
		this.#fetching = result.isFetching;
		this.updatedAt = !dropped && result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		// Set as a read settles, and kept while the next runs: query-core forgets
		// the error of a value never read as soon as it reads it again
		if (!result.isFetching) {
			this.error = result.status === 'error' ? this.#asError(result.error) : null;
		}

		// A retry lasts while the failure stands: a read landed, or the value was forgotten
		if (!result.isFetching && result.status !== 'error') this.#dropRetry();
		const retry = options.retry ?? options.source !== undefined;
		if (settledFailure && retry && result.errorUpdatedAt !== this.#retriedFailureAt) {
			this.#retriedFailureAt = result.errorUpdatedAt;
			this.#retryAfter(this.#target);
		}
	}

	#asError(failure: unknown): Error {
		return failure instanceof Error ? failure : new Error(`Failed to ${this.#options.label}`);
	}

	#retryAfter(target: Target<T>) {
		this.#dropRetry();
		const failures = reads.get(hashKey(target.key))?.failures ?? 1;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			if (this.#target === target) void this.#read();
		}, retryDelay(failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}

	// Read once `ms` have passed with no other key selected: a value read for what is typed
	#readAfter(ms: number) {
		this.#stopWaiting();
		this.#waiting = true;
		this.#wait = setTimeout(() => {
			this.#wait = undefined;
			this.#waiting = false;
			void this.#read();
		}, ms);
	}

	#stopWaiting() {
		clearTimeout(this.#wait);
		this.#wait = undefined;
		this.#waiting = false;
	}

	#restartPolling(readIfOld: boolean) {
		this.#stopPolling?.();
		this.#stopPolling = undefined;
		if (this.#periods.size === 0) return;
		const interval = Math.min(...this.#periods.values());
		// Once a block is on the block clock's beat, with everything else read once a block
		this.#stopPolling =
			interval === BLOCK_TIME_MS
				? everyBlock(() => void this.#read())
				: poll(() => void this.#read(), interval);
		const target = this.#target;
		if (!readIfOld || !target) return;
		const updatedAt = queryClient.getQueryState(target.key)?.dataUpdatedAt ?? 0;
		if (!updatedAt || Date.now() - updatedAt >= interval) void this.#read();
	}

	#leave(target: Target<T>) {
		if (!target.forgetUnshown) return;
		const query = queryClient.getQueryCache().get(hashKey(target.key));
		if (!query || query.getObserversCount() > 0) return;
		queryClient.getQueryCache().remove(query);
		reads.delete(hashKey(target.key));
	}

	// A value for inputs, once its component is gone: polls, retries, the wait and the observer
	#destroy() {
		this.#dropRetry();
		this.#stopWaiting();
		this.#stopPolling?.();
		this.#stopPolling = undefined;
		this.#periods.clear();
		this.#unsubscribe();
		this.#observer.destroy();
		if (this.#target) this.#leave(this.#target);
	}
}
