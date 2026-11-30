// A component's value: read for the component's inputs, made while the
// component initialises and gone with it. It reads whenever the inputs name
// another key, after a failure until a read lands, and after a transaction
// that changes it. A value a store holds is a Web3Value.

import { untrack } from 'svelte';
import { entryFor, hashKey, type Entry, type Holder } from './cache.svelte.js';
import type { KeyedRead } from './web3Value.svelte.js';
import { onInvalidate, type DataTag } from './invalidation.js';
import { INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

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
export class Web3Resource<T> implements Holder {
	// A read waits for the inputs to stop changing
	#waiting = $state(false);
	#wait: ReturnType<typeof setTimeout> | undefined;
	readonly #options: Web3ResourceOptions<T>;
	readonly #wanted = $derived.by(() => this.#options.source());

	// The entry of the key being read, and what was asked of it; null when
	// nothing is
	#entry = $state.raw<Entry<T> | null>(null);
	#target: KeyedRead<T> | null = null;
	#hash: string | null = null;
	// The last value of the previous key, shown until the new key's entry
	// changes hands: a read of it settles, or it is emptied
	#carry = $state.raw<{ value: T; settles: number } | null>(null);

	/** When `current` was read */
	readonly updatedAt = $derived.by(() => {
		const at = this.#entry?.updatedAt;
		return at ? new Date(at) : null;
	});

	/** Its failure is read again on its own: nothing else would read it (Holder) */
	readonly retry = true;

	constructor(options: Web3ResourceOptions<T>) {
		this.#options = options;
		$effect(() => () => {
			this.#stopWaiting();
			this.#select(null);
		});
		$effect(() => void this.#follow(this.#wanted));
		const tags = options.invalidatedBy;
		if (tags) $effect(() => onInvalidate(tags, () => this.#bringUpToDate()));
		if (options.quoteBound) $effect(() => onInvalidate('quotes', () => this.#dropTerms()));
	}

	/** The value of the key being read; null until one lands */
	get current(): T | null {
		const entry = this.#entry;
		if (!entry) return null;
		if (entry.value !== undefined) return entry.value;
		const carry = this.#carry;
		return carry && carry.settles === entry.settles && !entry.failure ? carry.value : null;
	}

	/**
	 * Why the latest read that settled failed, kept while the next one runs,
	 * so a value whose read keeps failing shows its failure between reads too.
	 * Null once a read lands, and for another key.
	 */
	get error(): Error | null {
		return this.#entry?.failure ?? null;
	}

	/** A read is in progress, or waits for the inputs to stop changing */
	get loading(): boolean {
		return (this.#entry?.loading ?? false) || this.#waiting;
	}

	/** The retry of a failure that stands (Holder) */
	askAgain(): void {
		void this.#read();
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
			return this.#read();
		});
	}

	// The terms it holds reverted: shown no more, not even until fresh ones
	// land, which nobody waits for (txContext doesn't). A read that waits for
	// typing to stop reads on its own
	#dropTerms() {
		untrack(() => {
			this.#carry = null;
			this.#entry?.reset();
		});
		this.refresh();
	}

	// Reads what the inputs name from now on, and on a new key reads it, or
	// waits for typing to stop. Says whether the key changed
	#follow(wanted: KeyedRead<T> | null): boolean {
		const changed = this.#select(wanted);
		if (changed) this.#stopWaiting();
		if (wanted && changed) {
			if (this.#options.debounce) this.#readAfter(INPUT_DEBOUNCE_MS);
			else void this.#read();
		}
		return changed;
	}

	// Shows this key from now on: its value, if held, at once, and nothing is
	// read until asked. Null shows nothing. Says whether the key changed: the
	// same key again is the same value, whatever objects it was rebuilt from
	#select(wanted: KeyedRead<T> | null): boolean {
		return untrack(() => {
			const hash = wanted && hashKey(wanted.key);
			this.#target = wanted;
			if (hash === this.#hash) return false;
			const held = this.current;
			const previous = this.#entry;
			const entry = wanted && entryFor<T>(wanted.key);
			this.#carry =
				this.#options.keepWhileLoading && entry && held !== null
					? { value: held, settles: entry.settles }
					: null;
			this.#hash = hash;
			this.#entry = entry;
			entry?.hold(this);
			previous?.leave(this, this.#options.forgetUnshown ?? false);
			return true;
		});
	}

	// Read now, or join the read in progress, by the cache's rules. Untracked,
	// so an effect that calls it subscribes to nothing the read takes (a debt
	// read inside it). Never rejects
	#read(): Promise<unknown> {
		return untrack(() => {
			const target = this.#target;
			const entry = this.#entry;
			if (!target || !entry) return Promise.resolve();
			return entry.ask({ read: target.read, label: this.#options.label, share: false });
		});
	}

	// Read once `ms` have passed with no other key selected: a value read for what is typed
	#readAfter(ms: number) {
		this.#stopWaiting();
		this.#waiting = true;
		this.#wait = setTimeout(() => {
			this.#wait = undefined;
			this.#waiting = false;
			void this.#read();
		}, ms);
	}

	#stopWaiting() {
		clearTimeout(this.#wait);
		this.#wait = undefined;
		this.#waiting = false;
	}
}
