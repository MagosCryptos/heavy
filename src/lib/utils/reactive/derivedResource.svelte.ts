// A value loaded asynchronously from reactive inputs: a wallet balance, a
// fee prediction, a quote. SPIKE: a face of Web3Query (web3Query.svelte.ts),
// which keeps each set of inputs' value under a key of its own and holds the
// read rules and the retries; this keeps the debounce, and tells an input
// change from a refresh.

import { untrack } from 'svelte';
import { onInvalidate, type DataTag } from './invalidation.js';
import { Web3Query } from './web3Query.svelte.js';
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
	readonly #load: () => Load<T> | null;
	// The load whose key the query reads; another one is an input change on its way
	#selected: Load<T> | null | undefined = undefined;
	#debouncing = $state(false);

	constructor(source: () => Load<T> | null, options: DerivedResourceOptions) {
		const query = new Web3Query<T>({
			label: options.label,
			retry: true,
			keepWhileLoading: options.keepWhileLoading,
			// The object the load returned, never an earlier equal one
			structuralSharing: false,
			// No one else reads this resource's keys
			forgetOnLeave: true
		});
		this.#query = query;
		const resource = ++resources;
		// A new closure whenever an input the source reads changes
		const load = $derived.by(source);
		this.#load = () => load;

		$effect(() => () => query.destroy());

		$effect(() => {
			const next = load;
			this.#selected = next;
			if (!next) {
				query.select(null);
				return;
			}
			query.select({ key: ['derived', resource, closureId(next as Load<unknown>)], read: next });
			if (!options.debounce) {
				void query.read();
				return;
			}
			this.#debouncing = true;
			const timer = setTimeout(() => {
				this.#debouncing = false;
				void query.read();
			}, INPUT_DEBOUNCE_MS);
			return () => {
				clearTimeout(timer);
				this.#debouncing = false;
			};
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
			// An input change on its way, or a debounce waiting, loads anyway
			if (this.#load() !== this.#selected || !this.#selected || this.#debouncing) return;
			void this.#query.read();
		});
	}
}
