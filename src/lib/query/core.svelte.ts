// The rules Web3Query (a store's value, asked for under a key) and
// Web3Resource (a component's value, read for its inputs) share. The cache
// keeps the value by key (cache.ts); this decides when a read goes out and
// holds what it brings in $state. Not exported from the index: a caller makes
// one of the two.
//
// - Join or replace: a read in progress answers an ask only when it began
//   after the latest transaction landed, for the same input; any other is
//   cancelled and read again, so only the newest is applied. This holds
//   whether or not a value is held, which query-core's own `cancelRefetch`
//   doesn't: with none held, it joins.
// - An ask is answered by the read it started or joined, or, once that one is
//   replaced after a transaction, by the read that replaced it: whoever waits
//   is never handed what was held before (`read`, `valueOf`).
// - A deadline: a read that hasn't settled in `READ_TIMEOUT_MS` has failed,
//   so a read that never settles can't hold every ask after it.
// - One failure flag: `error` is the failure of the latest read that
//   settled, kept while the next one runs. A run of failures is logged once.
// - A read is handed a signal, aborted when the read is replaced, forgotten
//   or past its deadline, so a read that heeds it stops sending requests.
// - A retry reads a failure again at `retryDelay` (5, 15, 45 s, then every
//   minute), while the tab is visible, until a read lands.
// - query-core never reads on its own: every query is disabled, and the
//   timers are poll's (poll.ts), which skip a hidden tab.

import { untrack } from 'svelte';
import {
	QueryObserver,
	type Query,
	type QueryKey,
	type QueryObserverOptions,
	type QueryObserverResult
} from '@tanstack/query-core';
import { hashKey, queryClient } from './cache.js';
import { invalidationCount } from './invalidation.js';
import { poll } from './poll.js';
import { READ_TIMEOUT_MS, retryDelay } from '#lib/utils/timing.js';

/**
 * What a read is handed. `signal` is aborted when the read is replaced (after
 * a transaction, or for other input), forgotten, or past its deadline. A read
 * that takes it is also cancelled once nothing shows its key: query-core
 * cancels a read whose signal was taken when its last observer leaves.
 */
export interface ReadContext {
	readonly signal: AbortSignal;
}

/** What is read: the key the value is kept under, how to read it, what it is asked, and whether to forget it once nothing shows it */
export interface Target<T> {
	key: QueryKey;
	read: (previous: T | null, context: ReadContext) => Promise<T>;
	input?: unknown;
	forgetUnshown?: boolean;
}

interface Rules {
	label: string;
	retry: boolean;
	dropOnFailure?: boolean;
	keepWhileLoading?: boolean;
	structuralSharing: boolean;
}

/**
 * How an ask ended: a read that answers it landed or failed, or the key was
 * emptied meanwhile, which a look at it tells (`settled`); or what was asked
 * of the key changed, and the read for the old question was dropped
 * (`superseded`)
 */
type Outcome = 'settled' | 'superseded';

// What everyone waiting on one read waits for. A read that is replaced passes
// it on: the outcome is then the replacement's
interface Answer {
	done: Promise<Outcome>;
	settle: (outcome: Outcome) => void;
	replaced: boolean;
}

function answer(): Answer {
	let settle!: (outcome: Outcome) => void;
	const done = new Promise<Outcome>((resolve) => (settle = resolve));
	return { done, settle, replaced: false };
}

// The latest read of each key: which it is, when it began (as a count of
// invalidations), for what input, the failures in a row before it, and what
// its askers wait for
interface Read {
	id: number;
	invalidations: number;
	input: unknown;
	failures: number;
	answer?: Answer;
}
const reads = new Map<string, Read>();
let readIds = 0;

// Ends a key's record: a read in progress is marked, so a failure it brings
// later is not this key's, and the next failure is a first again. Whoever
// waits on it is let go by the reset that empties the key
function dropRead(hash: string) {
	const read = reads.get(hash);
	if (read) read.id = ++readIds;
	reads.delete(hash);
}

/** Empties a key as if it had never been read: its value, a read in progress, and its run of failures */
export function resetQuery(query: Query) {
	dropRead(query.queryHash);
	query.reset();
}

function sameInput(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	const fields = Object.entries(a);
	return (
		fields.length === Object.keys(b).length &&
		fields.every(([name, value]) => Object.is(value, (b as Record<string, unknown>)[name]))
	);
}

// The read, or a failure once `READ_TIMEOUT_MS` has passed without it,
// which `stop` is told of
function withDeadline<T>(read: Promise<T>, label: string, stop: AbortController): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			const reason = new Error(`Failed to ${label}: no answer in ${READ_TIMEOUT_MS / 1000} s`);
			stop.abort(reason);
			reject(reason);
		}, READ_TIMEOUT_MS);
	});
	return Promise.race([read, deadline]).finally(() => clearTimeout(timer));
}

const NOTHING: QueryKey = ['web3Query', 'nothing'];
const NONE = Symbol('none');

export abstract class QueryCore<T> {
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

	readonly #rules: Rules;
	readonly #observer: QueryObserver<T, unknown, T, T, QueryKey>;
	readonly #unsubscribe: () => void;
	#target: Target<T> | null = null;
	// The last value of the previous key, shown while the new one loads
	#carry: T | typeof NONE = NONE;
	#stopRetry: (() => void) | undefined;
	// The failure a retry was set for: each is retried once
	#retriedFailureAt = 0;

	protected constructor(rules: Rules) {
		this.#rules = rules;
		this.#observer = new QueryObserver<T, unknown, T, T, QueryKey>(queryClient, {
			queryKey: NOTHING,
			enabled: false
		});
		this.#unsubscribe = this.#observer.subscribe((result) => this.#apply(result));
	}

	/** A read is in progress */
	get loading(): boolean {
		return this.#fetching;
	}

	/** What is read; null when nothing is */
	protected get target(): Target<T> | null {
		return this.#target;
	}

	/** A retry is set for the failure that stands: it will read on its own */
	protected get retrying(): boolean {
		return this.#stopRetry !== undefined;
	}

	/**
	 * Read this from now on: its value, if held, shows at once, and nothing is
	 * read until asked. Null reads nothing and shows nothing. Says whether the
	 * key changed: the same key again is the same value.
	 */
	protected select(target: Target<T> | null): boolean {
		return untrack(() => {
			const previous = this.#target;
			const sameKey =
				target === null
					? previous === null
					: !!previous && hashKey(target.key) === hashKey(previous.key);
			if (!sameKey) {
				this.#dropRetry();
				const held = this.current;
				this.#carry = this.#rules.keepWhileLoading && target && held !== null ? held : NONE;
			}
			this.#target = target;
			this.#observer.setOptions(this.#observerOptions());
			// query-core tells of a result that changed, and two keys never read
			// have the same one: what was kept from the key before would stay
			if (!sameKey) this.#apply(this.#observer.getCurrentResult(), true);
			if (!sameKey && previous) this.#leave(previous);
			return !sameKey;
		});
	}

	/**
	 * Read now, or join the read in progress, by the rules above. Resolves once
	 * a read that answers it has landed or failed, one that replaced the read it
	 * joined included, or the key was emptied or asked something else
	 * meanwhile; says which. Never rejects. Untracked, so an effect that calls it subscribes to nothing the
	 * read takes (a debt read inside it).
	 */
	protected read(): Promise<Outcome> {
		return untrack(() => this.#readNow());
	}

	/**
	 * The value a read that answers this ask brought, by `read`'s rules, for
	 * the key being read when asked. Rejects with that read's failure, and when
	 * the key was emptied or asked something else while it waited.
	 */
	protected async valueOf(): Promise<T> {
		const target = this.#target;
		if (!target) throw new Error(`Failed to ${this.#rules.label}: nothing is asked for`);
		const outcome = await this.read();
		if (outcome === 'superseded') {
			throw new Error(`Failed to ${this.#rules.label}: asked something else meanwhile`);
		}
		const state = queryClient.getQueryCache().get(hashKey(target.key))?.state;
		if (!state || state.status === 'pending') {
			throw new Error(`Failed to ${this.#rules.label}: forgotten meanwhile`);
		}
		if (state.status === 'error') throw this.#asError(state.error);
		return state.data as T;
	}

	/**
	 * Empties the key being read as if it had never been read: its value, a
	 * read in progress and its run of failures, and the value kept from the
	 * previous key while this one loads. Nothing is shown until a read lands;
	 * reads nothing itself.
	 */
	protected drop() {
		untrack(() => {
			this.#carry = NONE;
			// The observer's options built the query, so there is one to reset
			const query = this.#target && queryClient.getQueryCache().get(hashKey(this.#target.key));
			if (query) resetQuery(query);
		});
	}

	/** Stops reading for good: the retry, the observer, and an unshown value */
	protected destroy() {
		this.#dropRetry();
		this.#unsubscribe();
		this.#observer.destroy();
		if (this.#target) this.#leave(this.#target);
	}

	#observerOptions(): QueryObserverOptions<T, unknown, T, T, QueryKey> {
		const target = this.#target;
		if (!target) return { queryKey: NOTHING, enabled: false };
		return {
			queryKey: target.key,
			queryFn: (context) => this.#run(target, context),
			enabled: false,
			structuralSharing: this.#rules.structuralSharing
		};
	}

	async #readNow(): Promise<Outcome> {
		const target = this.#target;
		if (!target) return 'settled';
		const hash = hashKey(target.key);
		const inProgress = queryClient.getQueryCache().get(hash)?.state.fetchStatus === 'fetching';
		if (!inProgress) return this.#start(hash);
		const read = reads.get(hash);
		const sameQuestion = read !== undefined && sameInput(read.input, target.input);
		if (sameQuestion && read.invalidations === invalidationCount()) {
			return read.answer?.done ?? this.#start(hash);
		}
		// Marked at once: the cancel settles later than its failure can, and
		// the read's own end must not answer those who wait on it
		const replaced = read?.answer;
		if (replaced) replaced.replaced = true;
		if (read) read.id = ++readIds;
		await queryClient.cancelQueries({ queryKey: target.key, exact: true });
		// By key: a resource's source that ran again meanwhile made a new
		// target for the same key, and that key still has to be read
		if (!this.#target || hashKey(this.#target.key) !== hash) {
			replaced?.settle('superseded');
			return 'superseded';
		}
		const outcome = this.#start(hash);
		// Those who asked the same question wait for its replacement; those who
		// asked another were answered by nothing
		if (replaced) {
			if (sameQuestion) void outcome.then(replaced.settle);
			else replaced.settle('superseded');
		}
		return outcome;
	}

	// Starts a read of the key, which runs the read at once (query-core calls
	// it as the fetch begins), so its record holds what its askers wait for.
	// Two asks that replaced the same read both come here, and the second
	// joins the read the first began: it waits on that read's answer, which a
	// new one in its place would cut off from the read that replaces it next
	#start(hash: string): Promise<Outcome> {
		const before = reads.get(hash)?.id;
		const fetched = this.#observer.refetch({ cancelRefetch: false });
		const read = reads.get(hash);
		if (!read) return fetched.then(() => 'settled');
		// One marked replaced is left to whoever replaces it, who may be this ask
		const held = read.id === before ? read.answer : undefined;
		if (held && !held.replaced) return held.done;
		const started = answer();
		read.answer = started;
		void fetched.then(() => {
			if (!started.replaced) started.settle('settled');
		});
		return started.done;
	}

	async #run(target: Target<T>, cancel: ReadContext): Promise<T> {
		const hash = hashKey(target.key);
		const read = reads.get(hash) ?? { id: 0, invalidations: 0, input: undefined, failures: 0 };
		reads.set(hash, read);
		const id = ++readIds;
		Object.assign(read, { id, invalidations: invalidationCount(), input: target.input });
		const previous = queryClient.getQueryData<T>(target.key) ?? null;
		// Aborted at the deadline, or when query-core cancels the read. Tied to
		// query-core's signal only once the read takes it: taking it tells
		// query-core the read can stop, and a read that never does keeps going
		// when its key is left, to land under it
		const stop = new AbortController();
		let tied = false;
		// query-core stopped it (replaced, forgotten, its key left): what it
		// throws then is not a failure of the key
		let cancelled = false;
		const context: ReadContext = {
			get signal() {
				if (!tied) {
					tied = true;
					const outer = cancel.signal;
					const onCancel = () => {
						cancelled = true;
						stop.abort(outer.reason);
					};
					if (outer.aborted) onCancel();
					else outer.addEventListener('abort', onCancel, { once: true });
				}
				return stop.signal;
			}
		};
		try {
			// A read that throws as it starts (parseEther on partial input) fails here too
			const value = await withDeadline(target.read(previous, context), this.#rules.label, stop);
			if (read.id === id) read.failures = 0;
			return value;
		} catch (error) {
			// A read replaced or stopped since is not this key's failure
			if (read.id === id && !cancelled) {
				if (read.failures === 0) console.error(`Failed to ${this.#rules.label}:`, error);
				read.failures++;
			}
			throw error;
		}
	}

	// `turned`: the key was just turned to, so nothing shown before is its own
	#apply(result: QueryObserverResult<T, unknown>, turned = false) {
		if (!this.#target) {
			this.current = null;
			this.#fetching = false;
			this.error = null;
			this.updatedAt = null;
			return;
		}
		const settledFailure = !result.isFetching && result.status === 'error';
		if (result.data !== undefined || settledFailure) this.#carry = NONE;
		const dropped = this.#rules.dropOnFailure && result.status === 'error';
		const value = result.data ?? (this.#carry === NONE ? null : this.#carry);
		this.current = dropped ? null : value;
		this.#fetching = result.isFetching;
		this.updatedAt = !dropped && result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		// Set as a read settles, and kept while the next runs: query-core forgets
		// the error of a value never read as soon as it reads it again. The
		// failure kept is this key's: one turned to while someone else reads it
		// shows its own, not the key before's
		if (!result.isFetching || turned) {
			this.error = result.status === 'error' ? this.#asError(result.error) : null;
		}

		// A retry lasts while the failure stands: a read landed, or the value was forgotten
		if (!result.isFetching && result.status !== 'error') this.#dropRetry();
		if (settledFailure && this.#rules.retry && result.errorUpdatedAt !== this.#retriedFailureAt) {
			this.#retriedFailureAt = result.errorUpdatedAt;
			this.#retryAfter(this.#target);
		}
	}

	#asError(failure: unknown): Error {
		return failure instanceof Error ? failure : new Error(`Failed to ${this.#rules.label}`);
	}

	#retryAfter(target: Target<T>) {
		this.#dropRetry();
		const hash = hashKey(target.key);
		const failures = reads.get(hash)?.failures ?? 1;
		// poll waits for a hidden tab to show; its first tick is the retry. By
		// key: a resource's source that ran again meanwhile made a new target
		// for the same key, which still failed
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			if (this.#target && hashKey(this.#target.key) === hash) void this.read();
		}, retryDelay(failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}

	#leave(target: Target<T>) {
		if (!target.forgetUnshown) return;
		const query = queryClient.getQueryCache().get(hashKey(target.key));
		if (!query || query.getObserversCount() > 0) return;
		queryClient.getQueryCache().remove(query);
		dropRead(query.queryHash);
	}
}
