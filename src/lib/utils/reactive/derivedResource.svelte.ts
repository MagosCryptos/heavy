// A value loaded asynchronously from reactive inputs: a wallet balance, a
// fee prediction, a quote. Pages used to hand-write the same $effect for
// each one (read the inputs, debounce, guard against a stale response
// landing on top of a newer one, log and clear on failure); this is that
// effect, written once.

import { untrack } from 'svelte';
import { invalidationCount, onInvalidate, type DataTag } from './invalidation.js';
import { poll } from './poll.js';
import { INPUT_DEBOUNCE_MS, retryDelay } from '../timing.js';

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
	current = $state.raw<T | null>(null);
	loading = $state(false);
	failed = $state(false);
	/** Why the last load failed, so a page can tell one failure from another */
	error = $state.raw<unknown>(null);
	#refreshes = $state(0);
	// The invalidation count when the newest load began
	#startedAt = 0;
	// Set by a refresh() that replaces the loads running: the next load drops theirs
	#replacing = false;

	constructor(source: () => Load<T> | null, options: DerivedResourceOptions) {
		// A new closure whenever an input the source reads changes, and the same
		// one when only a refresh() asked: that is how a run tells them apart
		const load = $derived.by(source);
		let lastLoad: Load<T> | null | undefined;
		// Moves on with the inputs, and at teardown: a result for an older one is dropped
		let generation = 0;
		let landedInGeneration = false;
		// Each load started takes the next number. Two run at once only when a
		// refresh replaced the older, and a load numbered below `replaced` lands
		// nothing
		let started = 0;
		let replaced = 0;
		let debouncing = false;
		// Failures in a row for these inputs, and the retry waiting to load again
		let failures = 0;
		let stopRetry: (() => void) | undefined;
		const dropRetry = () => {
			stopRetry?.();
			stopRetry = undefined;
		};

		$effect(() => () => {
			generation++;
			dropRetry();
		});

		// Writing state from an effect is what this class exists to contain:
		// the result arrives later than any $derived could wait for.
		$effect(() => {
			void this.#refreshes;
			const next = load;
			const isRefresh = next === lastLoad;
			lastLoad = next;
			if (!isRefresh) {
				generation++;
				landedInGeneration = false;
				failures = 0;
				dropRetry();
			}

			if (!next) {
				this.current = null;
				this.loading = false;
				this.failed = false;
				this.error = null;
				return;
			}

			if (!isRefresh && !options.keepWhileLoading) this.current = null;
			this.loading = true;
			// A reload for the same inputs keeps what the last load found until it
			// settles: a value whose last check failed must not pass for a good
			// one while it is checked again
			if (!isRefresh) {
				this.failed = false;
				this.error = null;
			}

			const forGeneration = generation;
			const run = () => {
				debouncing = false;
				const seq = ++started;
				this.#startedAt = invalidationCount();
				if (this.#replacing) {
					replaced = seq;
					this.#replacing = false;
				}
				// Starting from a resolved promise keeps the load out of the
				// effect's tracking and turns a synchronous throw (parseEther on
				// partial input, say) into an ordinary failure.
				Promise.resolve()
					.then(next)
					.then(
						(value) => {
							if (forGeneration !== generation || seq < replaced) return;
							landedInGeneration = true;
							failures = 0;
							dropRetry();
							this.current = value;
							this.failed = false;
							this.error = null;
							this.loading = seq !== started || debouncing;
						},
						(error) => {
							// A newer load, running or about to, decides instead
							if (forGeneration !== generation || seq !== started || debouncing) return;
							if (failures === 0) console.error(`Failed to ${options.label}:`, error);
							failures++;
							if (!landedInGeneration) this.current = null;
							this.loading = false;
							this.failed = true;
							this.error = error;

							dropRetry();
							// poll waits for a hidden tab to show; its first tick is the retry
							stopRetry = poll(() => {
								dropRetry();
								this.refresh();
							}, retryDelay(failures));
						}
					);
			};
			const timer = options.debounce ? setTimeout(run, INPUT_DEBOUNCE_MS) : undefined;
			if (timer === undefined) run();
			else debouncing = true;

			return () => {
				clearTimeout(timer);
				debouncing = false;
			};
		});

		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.refresh()));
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
		// effect to what it reads and bumps
		untrack(() => {
			if (this.loading) {
				if (this.#startedAt === invalidationCount()) return;
				this.#replacing = true;
			}
			this.#refreshes++;
		});
	}
}
