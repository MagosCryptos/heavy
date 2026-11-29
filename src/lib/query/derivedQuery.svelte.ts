// A component's query: a value read for the component's inputs, made while
// it initialises and gone with it.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { Web3Query } from './web3Query.svelte.js';
import { onInvalidate, type DataTag } from './invalidation.js';
import { INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

/** What a component's value is read for, named as a key, and how to read it */
export interface KeyedRead<T> {
	key: QueryKey;
	read: () => Promise<T>;
}

export interface DerivedQueryOptions {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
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
	 * (invalidation.ts), for as long as the component lives. The value stays
	 * until the new one lands, as it does for `refresh()`.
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

class DerivedQuery<T> extends Web3Query<T> {
	readonly #source: () => KeyedRead<T> | null;
	readonly #options: DerivedQueryOptions;
	readonly #wanted = $derived.by(() => this.#source());

	constructor(source: () => KeyedRead<T> | null, options: DerivedQueryOptions) {
		super({
			label: options.label,
			retry: true,
			keepWhileLoading: options.keepWhileLoading,
			// The object the read returned, never an earlier equal one: a quote
			// set aside is told from a fresh one by identity
			structuralSharing: false
		});
		this.#source = source;
		this.#options = options;
		$effect(() => () => this.destroy());
		$effect(() => void this.#follow(this.#wanted));
		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.refresh()));
	}

	/**
	 * Read again for the inputs as they are, a figure that moves on its own
	 * included: after a transaction, or once a block. Inputs that changed in
	 * this flush are followed first, so a refresh never reads what they were,
	 * and a read that waits for typing to stop answers it.
	 */
	override refresh(): Promise<void> {
		return untrack(() => {
			if (this.#follow(this.#wanted) || this.waiting) return Promise.resolve();
			return super.refresh();
		});
	}

	// Reads what the inputs name from now on, and on a new key reads it, or
	// waits for typing to stop. Says whether the key changed
	#follow(wanted: KeyedRead<T> | null): boolean {
		const changed = this.select(
			wanted && {
				key: ['derived', ...wanted.key],
				read: () => wanted.read(),
				forgetUnshown: this.#options.forgetUnshown
			}
		);
		if (wanted && changed) {
			if (this.#options.debounce) this.readAfter(INPUT_DEBOUNCE_MS);
			else void this.read();
		}
		return changed;
	}
}

/**
 * A value read for a component's inputs. Create during component
 * initialisation. `source` is tracked as a $derived is: it reads the inputs
 * and returns null (nothing to read: the value is null) or the key that
 * names them and the read. The same key again reads nothing, however the
 * objects it was worked out from were rebuilt (the loan, read once a block),
 * and every value with the key shares one read. A figure that moves on its
 * own (a debt accruing interest) is read inside the read, and `refresh()`,
 * once a block (`refreshEveryBlock`), takes it again.
 *
 *     const fee = derivedQuery(
 *       () => (amount > 0n ? { key: ['fee', amount], read: () => predictFee(amount) } : null),
 *       { label: 'predict upfront fee', debounce: true }
 *     );
 *
 * A failed read clears the value unless one has already landed for these
 * inputs; `error` stays through a read again of the same inputs until it
 * settles. It is read again after 5, 15 and 45 s, then every minute, while
 * the tab is visible, until one lands or the inputs change.
 */
export function derivedQuery<T>(
	source: () => KeyedRead<T> | null,
	options: DerivedQueryOptions
): Web3Query<T> {
	return new DerivedQuery(source, options);
}
