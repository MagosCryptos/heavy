// A value loaded asynchronously from reactive inputs: a wallet balance, a
// fee prediction, a quote. Pages used to hand-write the same $effect for
// each one (read the inputs, debounce, guard against a stale response
// landing on top of a newer one, log and clear on failure); this is that
// effect, written once.

import { untrack } from 'svelte';
import { onInvalidate, type DataTag } from './invalidation.js';

export interface DerivedResourceOptions {
	/** What a failure is logged as: `Failed to <label>:`. */
	label: string;
	/** Wait for the inputs to stop changing for this long before loading (ms). */
	debounce?: number;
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

/**
 * Create during component initialisation. `source` runs inside an effect:
 * the inputs it reads are tracked, and it returns either `null` (nothing to
 * load, so the value is null) or the load to run for those inputs.
 *
 *     const fee = new DerivedResource(
 *       () => (amount > 0n ? () => predictFee(amount) : null),
 *       { label: 'predict upfront fee', debounce: 300 }
 *     );
 *
 * The load itself runs untracked, after the debounce. When the inputs change
 * the pending load is dropped, so only the newest response is ever applied. A
 * failed load is logged and clears the value, except on a refresh().
 */
export class DerivedResource<T> {
	current = $state<T | null>(null);
	loading = $state(false);
	failed = $state(false);
	/** Why the last load failed, so a page can tell one failure from another */
	error = $state.raw<unknown>(null);
	#refreshes = $state(0);

	constructor(source: () => (() => Promise<T>) | null, options: DerivedResourceOptions) {
		let seenRefreshes = 0;

		// Writing state from an effect is what this class exists to contain:
		// the result arrives later than any $derived could wait for.
		$effect(() => {
			const refreshes = this.#refreshes;
			const isRefresh = refreshes !== seenRefreshes;
			seenRefreshes = refreshes;

			const load = source();
			if (!load) {
				this.current = null;
				this.loading = false;
				this.failed = false;
				this.error = null;
				return;
			}

			if (!isRefresh && !options.keepWhileLoading) this.current = null;
			this.loading = true;
			this.failed = false;
			this.error = null;

			let cancelled = false;
			const run = () => {
				// Starting from a resolved promise keeps the load out of the
				// effect's tracking and turns a synchronous throw (parseEther on
				// partial input, say) into an ordinary failure.
				Promise.resolve()
					.then(load)
					.then(
						(value) => {
							if (cancelled) return;
							this.current = value;
							this.loading = false;
						},
						(error) => {
							if (cancelled) return;
							console.error(`Failed to ${options.label}:`, error);
							if (!isRefresh) this.current = null;
							this.loading = false;
							this.failed = true;
							this.error = error;
						}
					);
			};
			const timer = options.debounce ? setTimeout(run, options.debounce) : undefined;
			if (timer === undefined) run();

			return () => {
				cancelled = true;
				clearTimeout(timer);
			};
		});

		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.refresh()));
	}

	/**
	 * Load again for the same inputs — after a transaction changed a balance,
	 * or on a polling interval. The current value stays until the new one
	 * lands, and stays if the reload fails.
	 */
	refresh() {
		// Untracked, so calling this from an effect doesn't subscribe that
		// effect to the counter it is bumping.
		this.#refreshes = untrack(() => this.#refreshes) + 1;
	}
}
