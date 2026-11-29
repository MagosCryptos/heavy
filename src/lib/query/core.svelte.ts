// What a Web3Query (a store's value, asked for under a key) and a
// Web3Resource (a component's value, read for its inputs) share: each shows
// one key of the cache at a time, and asks it to read. The cache's entry
// holds the value and decides what an ask does (cache.svelte.ts); this says
// which key is shown and what of it: `current`, `loading`, `error` and
// `updatedAt`, which follow the entry as any $state is followed. Not exported
// from the index: a caller makes one of the two.

import { untrack } from 'svelte';
import {
	entryFor,
	hashKey,
	type Entry,
	type Holder,
	type Outcome,
	type QueryKey,
	type ReadContext
} from './cache.svelte.js';

/** What is read: the key the value is kept under, how to read it, what it is asked, and whether to forget it once nothing shows it */
export interface Target<T> {
	key: QueryKey;
	read: (previous: T | null, context: ReadContext) => Promise<T>;
	input?: unknown;
	forgetUnshown?: boolean;
}

interface Rules {
	label: string;
	retry: boolean;
	dropOnFailure?: boolean;
	keepWhileLoading?: boolean;
	structuralSharing: boolean;
}

export abstract class QueryCore<T> implements Holder {
	readonly #rules: Rules;
	// The entry of the key being read; null when nothing is
	#entry = $state.raw<Entry<T> | null>(null);
	#target: Target<T> | null = null;
	#hash: string | null = null;
	// The last value of the previous key, shown until the new key's entry
	// changes hands: a read of it settles, or it is emptied
	#carry = $state.raw<{ value: T; settles: number } | null>(null);

	/** When `current` was read */
	readonly updatedAt = $derived.by(() => {
		const entry = this.#entry;
		return entry && entry.updatedAt && !this.#dropped(entry) ? new Date(entry.updatedAt) : null;
	});

	protected constructor(rules: Rules) {
		this.#rules = rules;
	}

	/** The value of the key being read; null until one lands */
	get current(): T | null {
		const entry = this.#entry;
		if (!entry || this.#dropped(entry)) return null;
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

	/** A read is in progress */
	get loading(): boolean {
		return this.#entry?.loading ?? false;
	}

	/** Whether its failure is read again on its own (Holder) */
	get retry(): boolean {
		return this.#rules.retry;
	}

	/** The retry of a failure that stands (Holder) */
	askAgain(): void {
		void this.read();
	}

	/** What is read; null when nothing is */
	protected get target(): Target<T> | null {
		return this.#target;
	}

	/** A retry is set for the failure that stands: it will read on its own */
	protected get retrying(): boolean {
		return untrack(() => this.#entry?.retrying ?? false);
	}

	/** When the value held was read, in ms, whatever a failure since has hidden; 0 with none */
	protected get heldAt(): number {
		return untrack(() => this.#entry?.updatedAt ?? 0);
	}

	/**
	 * Read this from now on: its value, if held, shows at once, and nothing is
	 * read until asked. Null reads nothing and shows nothing. Says whether the
	 * key changed: the same key again is the same value.
	 */
	protected select(target: Target<T> | null): boolean {
		return untrack(() => {
			const left = this.#target;
			const hash = target && hashKey(target.key);
			this.#target = target;
			if (hash === this.#hash) return false;
			const held = this.current;
			const previous = this.#entry;
			const entry = target && entryFor<T>(target.key);
			this.#carry =
				this.#rules.keepWhileLoading && entry && held !== null
					? { value: held, settles: entry.settles }
					: null;
			this.#hash = hash;
			this.#entry = entry;
			entry?.hold(this);
			previous?.leave(this, left?.forgetUnshown ?? false);
			return true;
		});
	}

	/**
	 * Read now, or join the read in progress, by the cache's rules. Resolves
	 * with how the read that answers it ended, one that replaced the read it
	 * joined included. Never rejects. Untracked, so an effect that calls it
	 * subscribes to nothing the read takes (a debt read inside it).
	 */
	protected read(): Promise<Outcome<T>> {
		return untrack(() => {
			const target = this.#target;
			const entry = this.#entry;
			if (!target || !entry) return Promise.resolve<Outcome<T>>({ status: 'dropped' });
			return entry.ask({
				read: target.read,
				input: target.input,
				label: this.#rules.label,
				share: this.#rules.structuralSharing
			});
		});
	}

	/**
	 * The value a read that answers this ask brought, by `read`'s rules, for
	 * the key being read when asked. Rejects with that read's failure, and when
	 * the key was emptied or asked something else while it waited.
	 */
	protected async valueOf(): Promise<T> {
		const { label } = this.#rules;
		if (!this.#target) throw new Error(`Failed to ${label}: nothing is asked for`);
		const outcome = await this.read();
		switch (outcome.status) {
			case 'landed':
				return outcome.value;
			case 'failed':
				throw outcome.error;
			case 'superseded':
				throw new Error(`Failed to ${label}: asked something else meanwhile`);
			case 'dropped':
				throw new Error(`Failed to ${label}: forgotten meanwhile`);
		}
	}

	/**
	 * Empties the key being read as if it had never been read: its value, a
	 * read in progress and its run of failures, and the value kept from the
	 * previous key while this one loads. Nothing is shown until a read lands;
	 * reads nothing itself.
	 */
	protected drop() {
		untrack(() => {
			this.#carry = null;
			this.#entry?.reset();
		});
	}

	/** Stops showing its key for good, which goes with it if it is to be forgotten unshown */
	protected destroy() {
		this.select(null);
	}

	// A value that is acted on shows nothing while its failure stands
	#dropped(entry: Entry<T>): boolean {
		return !!this.#rules.dropOnFailure && entry.failure !== null;
	}
}
