// SPIKE: DerivedResource's public shape over @tanstack/svelte-query's
// createQuery. Its first version (ec32d15) was svelte-query as it comes, and
// DerivedResource's own tests (tests/unit/utils/reactive/spike/) and the app's
// told what that does differently; each piece of glue below, marked GLUE,
// answers one of those differences, so the app's tests pass on it.
//
// The one liberty taken: the key. DerivedResource's inputs are whatever its
// source closes over, and a new closure means new inputs; here each closure
// gets a number, and that number is the query key. A real port would key by
// the values themselves (['upfrontFee', branchId, troveId, debt]).

import { untrack } from 'svelte';
import { QueryClient, createQuery, keepPreviousData } from '@tanstack/svelte-query';
import { hashKey } from '../web3Query.svelte.js';
import { invalidationCount, onInvalidate } from '../invalidation.js';
import { INPUT_DEBOUNCE_MS, retryDelay } from '../../timing.js';
import type { DataTag } from '../invalidation.js';

/** DerivedResource's options, as they were before Web3Query took its place (5b62061) */
export interface DerivedResourceOptions {
	label: string;
	debounce?: boolean;
	keepWhileLoading?: boolean;
	invalidatedBy?: DataTag | readonly DataTag[];
}

type Load<T> = () => Promise<T>;

/**
 * The cache this adapter and its findings run on: the app's as it was before
 * Web3Query (whose client disables every query and lets query-core read on
 * nothing of its own)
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
queryClient.mount();

let instances = 0;
let closures = 0;
const closureIds = new WeakMap<Load<unknown>, number>();
function closureId(load: Load<unknown> | null): number {
	if (!load) return 0;
	let id = closureIds.get(load);
	if (id === undefined) closureIds.set(load, (id = ++closures));
	return id;
}

export class DerivedResource<T> {
	readonly #query: ReturnType<typeof createQuery<T, Error>>;
	readonly #run: () => Load<T> | null;
	readonly #debouncing: () => boolean;
	readonly #keep: boolean;
	readonly #inputs: () => number;
	readonly #key: () => readonly unknown[];
	// The invalidation count when the newest load began
	#startedAt = 0;
	// Loads started, so only the newest one's failure counts
	#started = 0;
	// Failures in a row for each set of inputs, for the retry's wait
	readonly #failures = new Map<number, number>();
	// GLUE: query-core forgets the error of a query that holds no value as soon
	// as it reads it again; DerivedResource keeps saying it failed until the
	// reload settles (MatchedQuote's veto, the account page's alerts)
	#failure = $state.raw<{ inputs: number; error: unknown } | null>(null);

	constructor(source: () => Load<T> | null, options: DerivedResourceOptions) {
		const id = ++instances;
		this.#keep = options.keepWhileLoading ?? false;
		const load = $derived.by(source);

		// svelte-query has no debounce: the load the query runs trails the
		// source's by INPUT_DEBOUNCE_MS, and nothing (null) without a wait
		let settled = $state.raw<Load<T> | null>(null);
		let debouncing = $state(false);
		if (options.debounce) {
			$effect(() => {
				const next = load;
				if (!next) {
					settled = null;
					debouncing = false;
					return;
				}
				debouncing = true;
				const timer = setTimeout(() => {
					settled = next;
					debouncing = false;
				}, INPUT_DEBOUNCE_MS);
				return () => clearTimeout(timer);
			});
		}
		// GLUE: createQuery reads its options, and so the source, as it is
		// constructed; DerivedResource first reads it in an effect, once the
		// owner is built (LoanScreen's resources are field initialisers that
		// read a field its constructor sets after them)
		// ($effect.pre would not do: it runs as it is created)
		let ready = $state(false);
		$effect(() => {
			ready = true;
		});
		const run = $derived(ready ? (options.debounce ? settled : load) : null);
		const inputs = $derived(closureId(run as Load<unknown> | null));
		this.#run = () => run;
		this.#inputs = () => inputs;
		this.#key = () => ['derived', id, inputs];
		this.#debouncing = () => debouncing;

		this.#query = createQuery<T, Error>(
			() => {
				const run = this.#run();
				const inputs = this.#inputs();
				const failures = () => this.#failures.get(inputs) ?? 0;
				return {
					queryKey: this.#key(),
					queryFn: async () => {
						this.#startedAt = invalidationCount();
						const seq = ++this.#started;
						try {
							const value = await Promise.resolve().then(run!);
							if (seq === this.#started) {
								this.#failures.delete(inputs);
								if (this.#failure?.inputs === inputs) this.#failure = null;
							}
							return value;
						} catch (error) {
							if (seq === this.#started) {
								if (failures() === 0) console.error(`Failed to ${options.label}:`, error);
								this.#failures.set(inputs, failures() + 1);
								this.#failure = { inputs, error };
							}
							throw error;
						}
					},
					enabled: run !== null,
					retry: false,
					// GLUE: query-core notifies only when a property already read changes,
					// and svelte-query copies the result only then: a property read for the
					// first time later is the old one (svelteQueryFindings). No app test
					// misses it once the rest is in (these getters track nothing of the
					// result), but a port that reads the result at its sites would
					notifyOnChangeProps: 'all',
					// GLUE: a fresh quote with the same figures must be a new object, or
					// MatchedQuote takes it for the one the market moved past
					structuralSharing: false,
					networkMode: 'always',
					staleTime: Infinity,
					gcTime: 0,
					...(this.#keep ? { placeholderData: keepPreviousData } : {}),
					// The retry after a failure is a poll while the query is in error
					refetchInterval: (query) =>
						query.state.status === 'error' ? retryDelay(failures()) : false
				};
			},
			() => queryClient
		);

		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.refresh()));
	}

	get current(): T | null {
		// GLUE: keepPreviousData also keeps a value while the query is disabled
		if (!this.#run()) return null;
		if (this.#debouncing() && !this.#keep) return null;
		return this.#query.data ?? null;
	}

	get loading(): boolean {
		if (this.#debouncing()) return true;
		return this.#run() !== null && this.#query.isFetching;
	}

	get failed(): boolean {
		return this.#run() !== null && this.#failure?.inputs === this.#inputs();
	}

	get error(): unknown {
		return this.failed ? this.#failure!.error : null;
	}

	refresh() {
		untrack(() => {
			if (!this.#run()) return;
			if (this.#query.isFetching && this.#startedAt !== invalidationCount()) {
				// GLUE: told to replace a read while no value is held, query-core
				// joins it instead, and the read from before the transaction lands.
				// Cancelling it first drops what it brings; the cancel is not
				// synchronous, so the read is marked replaced at once
				this.#started++;
				const queryKey = this.#key();
				void queryClient
					.cancelQueries({ queryKey, exact: true })
					.then(() => this.#query.refetch({ cancelRefetch: false }));
				return;
			}
			void this.#query.refetch({ cancelRefetch: false });
		});
	}
}
