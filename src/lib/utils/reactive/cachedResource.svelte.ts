// A value read from a remote source (the chain, the subgraph) that a store
// keeps current. SPIKE: a face of Web3Query (web3Query.svelte.ts), which
// holds the cache, the read rules and the polls; this keeps what is a
// store's: the argument a value is read for, and whether it was asked for.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { onInvalidate, type DataTag } from './invalidation.js';
import { Web3Query, queryClient, readShared } from './web3Query.svelte.js';

export { queryClient, readShared };

export interface CachedResourceOptions<T, A = void> {
	/** Names the value in the cache: stores that read the same key share one read */
	key: QueryKey;
	/**
	 * For a value that is read for something, such as an account: what names
	 * that in the key. The value of each is cached apart, `current` is the one
	 * `fetch` was last given, and a read that lands for another is kept for
	 * it, never shown as this one's. Nothing is read, or polled, until `fetch`
	 * names an argument.
	 */
	argKey?: (arg: A) => string;
	/**
	 * Reads the value, and throws when it can't. `previous` is the last value
	 * read for this key and argument, for a read that keeps a part of it when
	 * part of the read fails: the cached one, even when `dropOnFailure` has
	 * emptied `current`.
	 */
	read: (previous: T | null, arg: A) => Promise<T>;
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** The message of `error` when what was thrown is not an Error */
	fallbackMessage: string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), once the value has been asked for (`fetch`, `start`),
	 * a failed read included: what nobody has asked for since it was last
	 * cleared is not read because of a transaction.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `lastUpdated`) null, until a read
	 * lands, instead of the last value. Off, the last value stays.
	 */
	dropOnFailure?: boolean;
}

/**
 * Create it once, as a store's field. `fetch()` reads now, or joins the read
 * in progress when it began after the latest transaction landed (any other
 * is dropped for it, so only the newest one is applied), and `start(ms)`
 * also reads every `ms` while the tab is visible, and on return to it when
 * an interval fell while it was hidden. Each `start` is its own: the value is
 * polled at the shortest interval among them, and a stop ends only its own.
 * A failed read keeps the last value and sets `error`; a read that lands
 * after a newer one is ignored.
 */
export class CachedResource<T, A = void> {
	readonly #options: CachedResourceOptions<T, A>;
	readonly #query: Web3Query<T>;
	// What `current` is the value for
	#arg: A | undefined = undefined;
	// Whether the value has been asked for since it was last cleared: only
	// such a value is read again because of a transaction
	#asked = false;

	constructor(options: CachedResourceOptions<T, A>) {
		this.#options = options;
		this.#query = new Web3Query<T>({ label: options.label, dropOnFailure: options.dropOnFailure });
		// A value that takes no argument is read under its key from the start
		if (!options.argKey) this.#query.select(this.#spec(undefined as A));
		if (options.invalidatedBy) {
			onInvalidate(options.invalidatedBy, () => (this.#asked ? this.fetch() : undefined));
		}
	}

	/** The last value read; null until one is */
	get current(): T | null {
		return this.#query.current;
	}

	get loading(): boolean {
		return this.#query.loading;
	}

	/** Why the latest read failed; null while a read runs and after one succeeds */
	get error(): Error | null {
		return this.#query.error === null ? null : this.#asError(this.#query.error);
	}

	/** When `current` was read */
	get lastUpdated(): Date | null {
		return this.#query.lastUpdated;
	}

	/** When the failure `error` reports happened; null while `error` is */
	get failedAt(): Date | null {
		return this.#query.failedAt;
	}

	/**
	 * Why the latest read that settled failed, kept while the next one runs,
	 * unlike `error`: a polled value whose read keeps failing shows its failure
	 * between reads too. Null once a read lands, and for another argument.
	 */
	get lastFailure(): Error | null {
		return this.#query.failed ? this.#asError(this.#query.lastFailure) : null;
	}

	#spec(arg: A) {
		const { key, argKey, read } = this.#options;
		return {
			key: argKey ? [...key, argKey(arg)] : key,
			arg,
			read: (previous: T | null) => read(previous, arg)
		};
	}

	#asError(failure: unknown): Error {
		return failure instanceof Error ? failure : new Error(this.#options.fallbackMessage);
	}

	/**
	 * Reads now, or joins the read in progress when that one began after the
	 * latest transaction landed and for an argument with the same fields: a
	 * poll slower than its interval still lands. Any other read in progress is
	 * replaced. Resolves once the read has landed or failed; never rejects.
	 * `arg` names what is read for, when the value is keyed by one: `current`
	 * is then its value, and nothing of the previous one's. A keyed value that
	 * has not been given one reads nothing.
	 */
	async fetch(arg?: A): Promise<void> {
		// Untracked: a page calls this from an $effect, and the read it starts
		// takes `current`, which the effect would then re-run for each time a
		// value lands
		const asked = untrack(() => {
			if (arg !== undefined) {
				this.#arg = arg;
				this.#query.select(this.#spec(arg));
			}
			if (!this.#query.spec) return false;
			this.#asked = true;
			return true;
		});
		if (asked) await this.#query.read();
	}

	/**
	 * Forgets the value, and drops a read in progress, for everything that
	 * shares the key; for a keyed value, that of every argument, and which one
	 * was last given. A transaction reads nothing until it is asked for again.
	 */
	clear() {
		this.#asked = false;
		if (this.#options.argKey && this.#arg !== undefined) {
			this.#arg = undefined;
			this.#query.select(null);
		}
		const exact = !this.#options.argKey;
		for (const query of queryClient
			.getQueryCache()
			.findAll({ queryKey: this.#options.key, exact })) {
			query.reset();
		}
	}

	/**
	 * Reads now unless a fresh value is held, then every `intervalMs`, or at the
	 * shortest interval another start asked for. Returns the stop, which ends
	 * this start only; calling it again does nothing.
	 */
	start(intervalMs: number): () => void {
		this.#asked = true;
		return this.#query.poll(intervalMs);
	}
}
