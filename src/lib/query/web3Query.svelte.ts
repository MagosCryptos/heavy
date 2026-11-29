// What every value read from the chain, the subgraph or an API is: a
// Web3Query. The cache keeps the value by key (cache.ts); this decides when
// to read it, by one set of rules, and holds it in $state. It comes in two
// kinds: a store's (StoreQuery: asked for, kept fresh at a period, read per
// account) and a component's (derivedQuery: read for the component's inputs).
//
// - Join or replace: a read in progress answers an ask only when it began
//   after the latest transaction landed, for the same input; any other is
//   cancelled and read again, so only the newest is applied. This holds
//   whether or not a value is held, which query-core's own `cancelRefetch`
//   doesn't: with none held, it joins.
// - One failure flag: `error` is the failure of the latest read that
//   settled, kept while the next one runs. A run of failures is logged once.
// - A kind that retries reads a failure again at `retryDelay` (5, 15, 45 s,
//   then every minute), while the tab is visible, until a read lands.
// - The timers are poll's (poll.ts), which skip a hidden tab
//   as everything else does.

import { untrack } from 'svelte';
import {
	QueryObserver,
	type QueryKey,
	type QueryObserverOptions,
	type QueryObserverResult
} from '@tanstack/query-core';
import { hashKey, queryClient } from './cache.js';
import { invalidationCount } from './invalidation.js';
import { poll } from './poll.js';
import { retryDelay } from '#lib/utils/timing.js';

/** What is read: the key the value is kept under, and how to read it */
export interface QueryTarget<T> {
	key: QueryKey;
	/** Reads the value; `previous` is the last one kept under this key */
	read: (previous: T | null) => Promise<T>;
	/**
	 * What the read is asked, when one key is asked different questions (the
	 * troves' check for the rows the subgraph listed): a read in progress
	 * answers only an ask whose input has the same fields
	 */
	input?: unknown;
	/** Forget the value once nothing shows it: what was typed in, or quoted */
	forgetUnshown?: boolean;
}

/** How a kind of query treats its reads */
interface QueryRules {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/** After a failure, read again at `retryDelay` until a read lands */
	retry?: boolean;
	/** A failed read leaves `current` and `updatedAt` null until a read lands */
	dropOnFailure?: boolean;
	/** When the key changes, show the last value until the new key's lands or fails */
	keepWhileLoading?: boolean;
	/** An equal result keeps the old object (query-core's structural sharing); on by default */
	structuralSharing?: boolean;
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

const NOTHING: QueryKey = ['web3Query', 'nothing'];
const NONE = Symbol('none');

export abstract class Web3Query<T> {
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
	#waiting = $state(false);

	readonly #rules: QueryRules;
	readonly #observer: QueryObserver<T, unknown, T, T, QueryKey>;
	readonly #unsubscribe: () => void;
	#target: QueryTarget<T> | null = null;
	// The last value of the previous key, shown while the new one loads
	#carry: T | typeof NONE = NONE;
	#stopRetry: (() => void) | undefined;
	// The failure a retry was set for: each is retried once
	#retriedFailureAt = 0;
	#wait: ReturnType<typeof setTimeout> | undefined;

	protected constructor(rules: QueryRules) {
		this.#rules = rules;
		this.#observer = new QueryObserver<T, unknown, T, T, QueryKey>(queryClient, {
			queryKey: NOTHING
		});
		this.#unsubscribe = this.#observer.subscribe((result) => this.#apply(result));
	}

	/** A read is in progress, or waits for the inputs to stop changing */
	get loading(): boolean {
		return this.#fetching || this.#waiting;
	}

	/**
	 * Bring the value up to date: read now, or join the read in progress when
	 * it began after the latest transaction landed and for the same input.
	 * The value stays until the new one lands, and stays if the read fails.
	 * Resolves once the read has landed or failed; never rejects.
	 */
	refresh(): Promise<void> {
		return this.read();
	}

	/** What is read; null when nothing is */
	protected get target(): QueryTarget<T> | null {
		return this.#target;
	}

	/** A read waits for the inputs to stop changing (`readAfter`) */
	protected get waiting(): boolean {
		return this.#waiting;
	}

	/**
	 * Read this from now on: its value, if held, shows at once, and nothing is
	 * read until asked. Null reads nothing and shows nothing. Says whether the
	 * key changed: the same key again is the same value.
	 */
	protected select(target: QueryTarget<T> | null): boolean {
		return untrack(() => {
			const previous = this.#target;
			const sameKey =
				target === null
					? previous === null
					: !!previous && hashKey(target.key) === hashKey(previous.key);
			if (!sameKey) {
				this.#dropRetry();
				this.#stopWaiting();
				this.#carry =
					this.#rules.keepWhileLoading && target && this.current !== null ? this.current : NONE;
			}
			this.#target = target;
			this.#observer.setOptions(this.#observerOptions());
			if (!sameKey && previous) this.#leave(previous);
			return !sameKey;
		});
	}

	/** Join or replace, as `refresh` says; untracked, so an effect that calls it subscribes to nothing the read takes */
	protected read(): Promise<void> {
		return untrack(() => this.#readNow());
	}

	/** Read once `ms` have passed with no other key selected: a value read for what is typed */
	protected readAfter(ms: number) {
		this.#stopWaiting();
		this.#waiting = true;
		this.#wait = setTimeout(() => {
			this.#wait = undefined;
			this.#waiting = false;
			void this.read();
		}, ms);
	}

	/** Stops reading for good: retries, the wait and the observer */
	protected destroy() {
		this.#dropRetry();
		this.#stopWaiting();
		this.#unsubscribe();
		this.#observer.destroy();
		if (this.#target) this.#leave(this.#target);
	}

	#observerOptions(): QueryObserverOptions<T, unknown, T, T, QueryKey> {
		const target = this.#target;
		if (!target) return { queryKey: NOTHING };
		return {
			queryKey: target.key,
			queryFn: () => this.#run(target),
			structuralSharing: this.#rules.structuralSharing ?? true
		};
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

	async #run(target: QueryTarget<T>): Promise<T> {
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
				if (read.failures === 0) console.error(`Failed to ${this.#rules.label}:`, error);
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
		const settledFailure = !result.isFetching && result.status === 'error';
		if (result.data !== undefined || settledFailure) this.#carry = NONE;
		const dropped = this.#rules.dropOnFailure && result.status === 'error';
		const value = result.data ?? (this.#carry === NONE ? null : this.#carry);
		this.current = dropped ? null : value;
		this.#fetching = result.isFetching;
		this.updatedAt = !dropped && result.dataUpdatedAt ? new Date(result.dataUpdatedAt) : null;

		// Set as a read settles, and kept while the next runs: query-core forgets
		// the error of a value never read as soon as it reads it again
		if (!result.isFetching) {
			this.error = result.status === 'error' ? this.#asError(result.error) : null;
		}

		// A retry lasts while the failure stands: a read landed, or the value was cleared
		if (!result.isFetching && result.status !== 'error') this.#dropRetry();
		if (settledFailure && this.#rules.retry && result.errorUpdatedAt !== this.#retriedFailureAt) {
			this.#retriedFailureAt = result.errorUpdatedAt;
			this.#retryAfter(this.#target);
		}
	}

	#asError(failure: unknown): Error {
		return failure instanceof Error ? failure : new Error(`Failed to ${this.#rules.label}`);
	}

	#retryAfter(target: QueryTarget<T>) {
		this.#dropRetry();
		const failures = reads.get(hashKey(target.key))?.failures ?? 1;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			if (this.#target === target) void this.read();
		}, retryDelay(failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}

	#stopWaiting() {
		clearTimeout(this.#wait);
		this.#wait = undefined;
		this.#waiting = false;
	}

	#leave(target: QueryTarget<T>) {
		if (!target.forgetUnshown) return;
		const query = queryClient.getQueryCache().get(hashKey(target.key));
		if (!query || query.getObserversCount() > 0) return;
		queryClient.getQueryCache().remove(query);
		reads.delete(hashKey(target.key));
	}
}
