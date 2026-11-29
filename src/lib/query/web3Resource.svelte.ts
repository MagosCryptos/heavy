// A component's value: read for the component's inputs, made while the
// component initialises and gone with it. It reads whenever the inputs name
// another key, after a failure until a read lands, and after a transaction
// that changes it. A store's value is a Web3Query.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { QueryCore, type ReadContext } from './core.svelte.js';
import { onInvalidate, type DataTag } from './invalidation.js';
import { INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

/**
 * What a component's value is read for, named as a key, and how to read it.
 * `previous` is the last value read for this key (null before the first),
 * never another key's. `signal` is aborted when the read is replaced, past
 * its deadline, or no longer shown by anything, for a read that can stop
 * (ReadContext). T is what the read returns, null included (no sBOLD
 * deposit), not what `previous` is.
 */
export interface KeyedRead<T> {
	key: QueryKey;
	read: (previous: NoInfer<T> | null, context: ReadContext) => Promise<T>;
}

export interface Web3ResourceOptions<T> {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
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
	 * by default, so a value is cleared once the inputs it was read for change,
	 * and one account's balance is never shown against another's. Once means
	 * when effects next run: a $derived that reads the inputs and `current` in
	 * the same update still sees the old inputs' value, which is why a value
	 * paired with its inputs carries them (MatchedQuote, a redemption quote).
	 */
	keepWhileLoading?: boolean;
	/**
	 * Forget a key's value once nothing shows it: a fee, a preview or a quote
	 * for what was typed in, which the next visit must not show as current.
	 * Off, the value stays for a visit back to the same inputs, which shows it
	 * at once while it is read again.
	 */
	forgetUnshown?: boolean;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), for as long as the component lives. The value stays
	 * until the new one lands.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * Its value is the terms a quote-bound step is built from (a swap quote, a
	 * redemption's simulation). When such a step reverts in its simulation,
	 * txContext invalidates `quotes`: the value is dropped at once and read
	 * again, where `invalidatedBy` keeps it until the new one lands, so Start
	 * again never hands the same terms back.
	 */
	quoteBound?: boolean;
}

/**
 * Make it while a component initialises. A failed read clears the value
 * unless one has already landed for these inputs, and is read again after 5,
 * 15 and 45 s, then every minute, while the tab is visible, until one lands
 * or the inputs change: nothing else would read it again. Its value is the
 * object its read returned, never an earlier equal one.
 *
 *     const fee = new Web3Resource({
 *       label: 'predict upfront fee',
 *       debounce: true,
 *       source: () => (amount > 0n ? { key: ['fee', amount], read: () => predictFee(amount) } : null)
 *     });
 */
export class Web3Resource<T> extends QueryCore<T> {
	// A read waits for the inputs to stop changing
	#waiting = $state(false);
	#wait: ReturnType<typeof setTimeout> | undefined;
	readonly #options: Web3ResourceOptions<T>;
	readonly #wanted = $derived.by(() => this.#options.source());

	constructor(options: Web3ResourceOptions<T>) {
		super({
			label: options.label,
			retry: true,
			keepWhileLoading: options.keepWhileLoading,
			structuralSharing: false
		});
		this.#options = options;
		$effect(() => () => {
			this.#stopWaiting();
			this.destroy();
		});
		$effect(() => void this.#follow(this.#wanted));
		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.#bringUpToDate()));
		if (options.quoteBound) $effect(() => onInvalidate('quotes', () => this.#dropTerms()));
	}

	/** A read is in progress, or waits for the inputs to stop changing */
	override get loading(): boolean {
		return super.loading || this.#waiting;
	}

	/**
	 * Read again for the inputs as they are, a figure that moves on its own
	 * included, without waiting: once a block (`refreshEveryBlock`), or as a
	 * page asks. A read in progress that began after the latest transaction
	 * answers it. Inputs that changed in this flush are followed first, so a
	 * refresh never reads what they were, and a read that waits for typing to
	 * stop answers it. A failure shows on `error`.
	 */
	refresh(): void {
		void this.#bringUpToDate();
	}

	// `refresh`, for the transaction that waits for what it reads (invalidation.ts)
	#bringUpToDate(): Promise<unknown> {
		return untrack(() => {
			if (this.#follow(this.#wanted) || this.#waiting) return Promise.resolve();
			return this.read();
		});
	}

	// The terms it holds reverted: shown no more, not even until fresh ones
	// land, which nobody waits for (txContext doesn't). A read that waits for
	// typing to stop reads on its own
	#dropTerms() {
		this.drop();
		this.refresh();
	}

	// Reads what the inputs name from now on, and on a new key reads it, or
	// waits for typing to stop. Says whether the key changed
	#follow(wanted: KeyedRead<T> | null): boolean {
		const changed = this.select(
			wanted && {
				key: ['resource', ...wanted.key],
				read: (previous, context) => wanted.read(previous, context),
				forgetUnshown: this.#options.forgetUnshown
			}
		);
		if (changed) this.#stopWaiting();
		if (wanted && changed) {
			if (this.#options.debounce) this.#readAfter(INPUT_DEBOUNCE_MS);
			else void this.read();
		}
		return changed;
	}

	// Read once `ms` have passed with no other key selected: a value read for what is typed
	#readAfter(ms: number) {
		this.#stopWaiting();
		this.#waiting = true;
		this.#wait = setTimeout(() => {
			this.#wait = undefined;
			this.#waiting = false;
			void this.read();
		}, ms);
	}

	#stopWaiting() {
		clearTimeout(this.#wait);
		this.#wait = undefined;
		this.#waiting = false;
	}
}
