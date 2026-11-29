// A store's query: made once, as the store's field, and kept for the life of
// the page. It reads when asked (`refresh`, `readFor`), at a period while a
// page wants it fresh (`refreshEvery`), and after a transaction that changes
// what it holds, once it has been asked for; `forget` empties it, as a change
// of account does.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { Web3Query, type QueryTarget } from './web3Query.svelte.js';
import { queryClient } from './cache.js';
import { onInvalidate, type DataTag } from './invalidation.js';
import { everyBlock } from './blockClock.svelte.js';
import { poll } from './poll.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

export interface StoreQueryOptions<T, A = void> {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/** The key the value is kept under: stores that read the same key share one read */
	key: QueryKey;
	/**
	 * Reads the value, and throws when it can't. `previous` is the last value
	 * read for this key and argument, for a read that keeps a part of it when
	 * part of the read fails: the cached one, even when `dropOnFailure` has
	 * emptied `current`.
	 */
	read: (previous: T | null, arg: A) => Promise<T>;
	/**
	 * For a value read for something, such as an account: what names it in the
	 * key. The value of each is kept apart, `current` is the one `readFor` was
	 * last given, and a read that lands for another is kept for it, never shown
	 * as this one's. Nothing is read, or kept fresh, until `readFor` names one.
	 */
	argKey?: (arg: A) => string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), once it has been asked for (`refresh`, `readFor`,
	 * `refreshEvery`), a failed read included; what nobody has asked for since
	 * it was last forgotten is not read because of a transaction.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `updatedAt`) null, until a read lands,
	 * instead of the last value
	 */
	dropOnFailure?: boolean;
	/** After a failure, read again at 5, 15 and 45 s, then every minute, until one lands */
	retry?: boolean;
}

/**
 * A failed read keeps the last value and sets `error`. A component's value is
 * a `derivedQuery`.
 */
export class StoreQuery<T, A = void> extends Web3Query<T> {
	readonly #options: StoreQueryOptions<T, A>;
	// Asked for since it was last forgotten: only such a value is read again
	// because of a transaction
	#asked = false;
	// The period each `refreshEvery` asked for, until its stop
	readonly #periods = new Map<symbol, number>();
	#stopPolling: (() => void) | undefined;

	constructor(options: StoreQueryOptions<T, A>) {
		super({ label: options.label, retry: options.retry, dropOnFailure: options.dropOnFailure });
		this.#options = options;
		// A value that takes no argument is read under its key from the start
		if (!options.argKey) this.select(this.#targetFor(undefined as A));
		// For the life of the store, which is the life of the page
		const tags = options.invalidatedBy;
		if (tags) onInvalidate(tags, () => (this.#asked ? this.refresh() : undefined));
	}

	#targetFor(arg: A): QueryTarget<T> {
		const { key, argKey, read } = this.#options;
		return {
			key: argKey ? [...key, argKey(arg)] : key,
			input: arg,
			read: (previous) => read(previous, arg)
		};
	}

	/**
	 * Read the value for `arg` (an account; the rows a check is for), which
	 * `current` shows from now on: with an `argKey`, nothing of the one before.
	 * A read in progress for the same answers it, as for `refresh`.
	 */
	readFor(arg: A): Promise<void> {
		untrack(() => this.select(this.#targetFor(arg)));
		return this.refresh();
	}

	/**
	 * As a Web3Query's; untracked, so a page that calls it from an $effect
	 * isn't run again each time a value lands. A value read for an argument
	 * reads nothing until `readFor` has named one.
	 */
	override refresh(): Promise<void> {
		untrack(() => {
			if (this.target) this.#asked = true;
		});
		return super.refresh();
	}

	/**
	 * Keeps the value fresh: reads now unless a value younger than `intervalMs`
	 * is held, then every `intervalMs` while the tab is visible (on the block
	 * clock's beat for `BLOCK_TIME_MS`), or at the shortest period another
	 * call asked for. Returns the stop, which ends this call's period only;
	 * calling it again does nothing.
	 */
	refreshEvery(intervalMs: number): () => void {
		const entry = Symbol('period');
		untrack(() => {
			this.#asked = true;
			this.#periods.set(entry, intervalMs);
			this.#restartPolling(true);
		});
		return () => {
			if (!this.#periods.delete(entry)) return;
			untrack(() => this.#restartPolling(false));
		};
	}

	#restartPolling(readIfOld: boolean) {
		this.#stopPolling?.();
		this.#stopPolling = undefined;
		if (this.#periods.size === 0) return;
		const interval = Math.min(...this.#periods.values());
		// Once a block is on the block clock's beat, with everything else read once a block
		this.#stopPolling =
			interval === BLOCK_TIME_MS
				? everyBlock(() => void this.read())
				: poll(() => void this.read(), interval);
		const target = this.target;
		if (!readIfOld || !target) return;
		const updatedAt = queryClient.getQueryState(target.key)?.dataUpdatedAt ?? 0;
		if (!updatedAt || Date.now() - updatedAt >= interval) void this.read();
	}

	/**
	 * Forgets the value, and drops a read in progress, for everything that
	 * shares the key; for a value read for an argument, that of every
	 * argument, and which one was last given. A transaction reads nothing
	 * until it is asked for again.
	 */
	forget() {
		this.#asked = false;
		const { key, argKey } = this.#options;
		if (argKey) this.select(null);
		for (const query of queryClient.getQueryCache().findAll({ queryKey: key, exact: !argKey })) {
			query.reset();
		}
	}
}
