// A value loaded asynchronously from reactive inputs: a wallet balance, a
// fee prediction, a quote. SPIKE: a face of Web3Query (web3Query.svelte.ts),
// which keeps each set of inputs' value under a key of its own and holds the
// read rules and the retries; this keeps the debounce, and tells an input
// change from a refresh.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { onInvalidate, type DataTag } from './invalidation.js';
import { Web3Query, hashKey, type Web3QuerySpec } from './web3Query.svelte.js';
import { INPUT_DEBOUNCE_MS } from '../timing.js';

export interface DerivedResourceOptions {
	/** What a failure is logged as: `Failed to <label>:`. */
	label: string;
	/** Wait for the inputs to stop changing (`INPUT_DEBOUNCE_MS`) before loading: a value read for what is typed */
	debounce?: boolean;
	/**
	 * Keep showing the last value while a load for new inputs is pending. Off
	 * by default, so a value is cleared as soon as the inputs it was loaded for
	 * change, and one account's balance is never shown against another's.
	 */
	keepWhileLoading?: boolean;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), for as long as the owner of this value lives. The
	 * value stays until the new one lands, as it does for refresh().
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
}

type Load<T> = () => Promise<T>;

/**
 * SPIKE: what a source may return instead of a bare load: the values the read
 * is for, named as a key. The same key again is the same inputs, however the
 * objects it was worked out from were rebuilt, so nothing is read again; and
 * every resource with the key shares one read and its value.
 */
export interface KeyedLoad<T> {
	key: QueryKey;
	read: Load<T>;
}

// How long a keyed value is kept once nothing shows it, for a page that
// comes back to the same inputs: their value shows at once while it is read again
const KEPT_UNSHOWN_MS = 5 * 60_000;

// Each set of inputs is a closure the source returns, kept under a key of
// its own: this resource's number and the closure's
let resources = 0;
let closures = 0;
const closureIds = new WeakMap<Load<unknown>, number>();
function closureId(load: Load<unknown>): number {
	let id = closureIds.get(load);
	if (id === undefined) closureIds.set(load, (id = ++closures));
	return id;
}

/**
 * Create during component initialisation. `source` is tracked as a $derived
 * is: it reads the inputs and returns either `null` (nothing to load, so the
 * value is null) or the load to run for those inputs.
 *
 *     const fee = new DerivedResource(
 *       () => (amount > 0n ? () => predictFee(amount) : null),
 *       { label: 'predict upfront fee', debounce: true }
 *     );
 *
 * The source reads plain values (ids, amounts, flags): an object rebuilt at
 * every read of what it holds (the loan, read once a block) is new inputs each
 * time, so the value would go and the load start over. A figure that moves
 * on its own (a debt accruing interest) is read inside the load, and a poll's
 * refresh() takes it again.
 *
 * The load itself runs untracked, after the debounce. A change of inputs
 * drops every load started for the old ones, so a value is only ever shown
 * for the inputs on screen. A refresh() joins the load already running, so a
 * reload slower than its poll still lands, unless that load began before the
 * latest transaction landed: then it loads again, and drops what the older
 * loads bring. A failed load clears the value unless one has already landed
 * for these inputs; `failed` and `error` stay through a reload of the same
 * inputs until it settles, so a page that sets the value aside on a failure
 * keeps it aside meanwhile. It is loaded again after 5, 15 and 45 s, then
 * every minute (`retryDelay`), while the tab is visible, until one lands or
 * the inputs change; a run of failures is logged once.
 */
export class DerivedResource<T> {
	readonly #query: Web3Query<T>;
	readonly #load: () => Load<T> | KeyedLoad<T> | null;
	// What the source returned that the query reads; another one is an input change on its way
	#selected: Load<T> | KeyedLoad<T> | null | undefined = undefined;
	#debouncing = $state(false);

	constructor(source: () => Load<T> | KeyedLoad<T> | null, options: DerivedResourceOptions) {
		const query = new Web3Query<T>({
			label: options.label,
			retry: true,
			keepWhileLoading: options.keepWhileLoading,
			// The object the load returned, never an earlier equal one
			structuralSharing: false
		});
		this.#query = query;
		const resource = ++resources;
		// A new closure whenever an input the source reads changes
		const load = $derived.by(source);
		this.#load = () => load;

		// Outside the effect: a source that runs again with the same key must
		// not drop the wait for it
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stopDebounce = () => {
			clearTimeout(timer);
			timer = undefined;
			this.#debouncing = false;
		};

		$effect(() => () => {
			stopDebounce();
			query.destroy();
		});

		$effect(() => {
			const next = load;
			this.#selected = next;
			if (!next) {
				stopDebounce();
				query.select(null);
				return;
			}
			const spec: Web3QuerySpec<T> =
				typeof next === 'function'
					? // No one else reads this closure's key
						{
							key: ['derived', resource, closureId(next as Load<unknown>)],
							read: next,
							private: true
						}
					: { key: ['keyed', ...next.key], read: next.read, gcTime: KEPT_UNSHOWN_MS };
			const sameKey = query.spec !== null && hashKey(query.spec.key) === hashKey(spec.key);
			query.select(spec);
			// The same values again: what was read for them stands
			if (sameKey) return;
			stopDebounce();
			if (!options.debounce) {
				void query.read();
				return;
			}
			this.#debouncing = true;
			timer = setTimeout(() => {
				timer = undefined;
				this.#debouncing = false;
				void query.read();
			}, INPUT_DEBOUNCE_MS);
		});

		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.refresh()));
	}

	get current(): T | null {
		return this.#query.current;
	}

	get loading(): boolean {
		return this.#debouncing || this.#query.loading;
	}

	get failed(): boolean {
		return this.#query.failed;
	}

	/** Why the last load failed, so a page can tell one failure from another */
	get error(): unknown {
		return this.#query.lastFailure;
	}

	/**
	 * Load again for the same inputs — after a transaction changed a balance,
	 * or on a polling interval. The current value stays until the new one
	 * lands, and stays if the reload fails. A load already running answers it,
	 * so a reload slower than the interval still lands, unless that load began
	 * before the latest transaction landed: then a new one replaces it.
	 */
	refresh() {
		// Untracked, so calling this from an effect doesn't subscribe that
		// effect to what it reads
		untrack(() => {
			const pending = this.#load();
			const selected = this.#selected;
			// Nothing to load, or a debounce waiting, which loads anyway
			if (!selected || this.#debouncing) return;
			// An input change on its way loads anyway; the same key again is no change
			if (pending !== selected && !sameKey(pending, selected)) return;
			void this.#query.read();
		});
	}
}

function sameKey<T>(a: Load<T> | KeyedLoad<T> | null, b: Load<T> | KeyedLoad<T>): boolean {
	if (!a || typeof a === 'function' || typeof b === 'function') return false;
	return hashKey(a.key) === hashKey(b.key);
}
