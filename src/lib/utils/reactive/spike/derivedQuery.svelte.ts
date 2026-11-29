// SPIKE: DerivedResource's public shape over @tanstack/svelte-query's
// createQuery, written the way svelte-query is meant to be used, with as
// little glue as the shape allows. Run against DerivedResource's own tests
// (tests/unit/utils/reactive/spike/), its failures are what svelte-query
// does not do the way the app relies on.
//
// The one liberty taken: the key. DerivedResource's inputs are whatever its
// source closes over, and a new closure means new inputs; here each closure
// gets a number, and that number is the query key. A real port would key by
// the values themselves (['upfrontFee', branchId, troveId, debt]).

import { untrack } from 'svelte';
import { createQuery, keepPreviousData } from '@tanstack/svelte-query';
import { queryClient } from '../cachedResource.svelte.js';
import { invalidationCount, onInvalidate } from '../invalidation.js';
import { INPUT_DEBOUNCE_MS, retryDelay } from '../../timing.js';
import type { DerivedResourceOptions } from '../derivedResource.svelte.js';

export type { DerivedResourceOptions };

type Load<T> = () => Promise<T>;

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
	// The invalidation count when the newest load began
	#startedAt = 0;
	// Failures in a row for each set of inputs, for the retry's wait
	readonly #failures = new Map<number, number>();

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
		this.#run = () => (options.debounce ? settled : load);
		this.#debouncing = () => debouncing;

		this.#query = createQuery<T, Error>(
			() => {
				const run = this.#run();
				const inputs = closureId(run as Load<unknown> | null);
				const failures = () => this.#failures.get(inputs) ?? 0;
				return {
					queryKey: ['derived', id, inputs],
					queryFn: async () => {
						this.#startedAt = invalidationCount();
						try {
							const value = await Promise.resolve().then(run!);
							this.#failures.delete(inputs);
							return value;
						} catch (error) {
							if (failures() === 0) console.error(`Failed to ${options.label}:`, error);
							this.#failures.set(inputs, failures() + 1);
							throw error;
						}
					},
					enabled: run !== null,
					retry: false,
					notifyOnChangeProps: 'all',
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
		if (this.#debouncing() && !this.#keep) return null;
		return this.#query.data ?? null;
	}

	get loading(): boolean {
		return this.#query.isFetching || this.#debouncing();
	}

	get failed(): boolean {
		return this.#query.isError;
	}

	get error(): unknown {
		return this.#query.error;
	}

	refresh() {
		untrack(() => {
			if (!this.#run()) return;
			const replace = this.#query.isFetching && this.#startedAt !== invalidationCount();
			void this.#query.refetch({ cancelRefetch: replace });
		});
	}
}
