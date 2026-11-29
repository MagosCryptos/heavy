// A store's value: asked for under a key, shared by everything that asks for
// that key, and kept for the life of the page. It reads when asked (`refresh`,
// `readFor`), at a period while a page wants it fresh (`refreshEvery`), and
// after a transaction that changes it once it has been asked for; `forget`
// empties it. A component's value is a Web3Resource.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { QueryCore, resetQuery, type ReadContext, type Target } from './core.svelte.js';
import { queryClient } from './cache.js';
import { onInvalidate, type DataTag } from './invalidation.js';
import { everyBlock } from './blockClock.svelte.js';
import { poll } from '#lib/utils/poll.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

export interface Web3QueryOptions<T, A> {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/** The key the value is kept under: stores that read the same key share one read */
	key: QueryKey;
	/**
	 * Reads the value, and throws when it can't. `previous` is the last value
	 * read for this key and argument, for a read that keeps a part of it when
	 * part of the read fails: the cached one, even when `dropOnFailure` has
	 * emptied `current`. `signal` is aborted when the read is replaced,
	 * forgotten or past its deadline, for a read that can stop (ReadContext).
	 */
	read: (previous: T | null, arg: A, context: ReadContext) => Promise<T>;
	/**
	 * For a value read for something, such as an account: what names it in the
	 * key, as its last element (`{ arg }`). The value of each is kept apart,
	 * `current` is the one `readFor` was last given, and a read that lands for
	 * another is kept for it, never shown as this one's. Nothing is read, or
	 * kept fresh, until `readFor` names one. Without it, one key is asked
	 * changing questions (the rows a check is for), and a read in progress
	 * answers only an argument of the same fields.
	 */
	argKey?: (arg: A) => string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), once it has been asked for (`refresh`, `readFor`), a
	 * failed read included, or while a page keeps it fresh (`refreshEvery`).
	 * The value stays until the new one lands.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `updatedAt`) null until a read lands,
	 * instead of the last value
	 */
	dropOnFailure?: boolean;
	/**
	 * After a failure, read again at 5, 15 and 45 s, then every minute, until
	 * one lands. Off by default: whoever asks reads again, and a store that
	 * reads in sequence must not see one step read alone.
	 */
	retry?: boolean;
}

function isArgument(element: unknown): boolean {
	return typeof element === 'object' && element !== null && 'arg' in element;
}

/**
 * Make it once, as a store's field. A failed read keeps the last value read
 * for that key, and sets `error`. An equal value read again keeps the object
 * already held, so a poll that brings nothing new re-renders nothing.
 *
 *     #pools = new Web3Query({ label: 'fetch pool stats', key: ['pools'], read: readPools });
 */
export class Web3Query<T, A = never> extends QueryCore<T> {
	readonly #options: Web3QueryOptions<T, A>;
	// Asked for since it was last forgotten: only such a value is read again
	// because of a transaction
	#asked = false;
	// The period each `refreshEvery` asked for, until its stop
	readonly #periods = new Map<symbol, number>();
	#stopPolling: (() => void) | undefined;

	constructor(options: Web3QueryOptions<T, A>) {
		super({
			label: options.label,
			retry: options.retry ?? false,
			dropOnFailure: options.dropOnFailure,
			structuralSharing: true
		});
		this.#options = options;
		// A value that takes no argument is read under its key from the start
		if (!options.argKey) this.select(this.#targetFor(undefined as A));
		// For the life of the store, which is the life of the page. A page that
		// keeps it fresh is asking for it, whatever was forgotten before
		const tags = options.invalidatedBy;
		if (tags) {
			onInvalidate(tags, () =>
				this.#asked || this.#periods.size > 0 ? this.refresh() : undefined
			);
		}
	}

	/**
	 * Bring the value up to date: read now, or join the read in progress when
	 * it began after the latest transaction landed and for the same argument.
	 * The value stays until the new one lands, and stays if the read fails.
	 * Resolves once the read has landed or failed; never rejects. A value read
	 * for an argument reads nothing until `readFor` has named one. Untracked,
	 * so a page that calls it from an $effect isn't run again each time a
	 * value lands.
	 */
	refresh(): Promise<void> {
		return untrack(() => {
			if (this.target) this.#asked = true;
			return this.read();
		});
	}

	/**
	 * Read it unless a value is held (one read and still standing, null
	 * included), for a page that shows a value nobody else may have read yet.
	 * A read in progress is joined, and a failure is read again, unless a
	 * retry is set for it (`retry`), which keeps its own schedule. Untracked,
	 * so an effect that calls it runs once, not again as a read lands or fails.
	 */
	ensureLoaded(): Promise<void> {
		return untrack(() =>
			this.updatedAt !== null || this.retrying ? Promise.resolve() : this.refresh()
		);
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
		// Its arguments' keys are its own plus `{ arg }`, which no store's key
		// holds: one whose key merely begins with this one's is left alone
		const own = (queryKey: QueryKey) =>
			!argKey || (queryKey.length === key.length + 1 && isArgument(queryKey.at(-1)));
		for (const query of queryClient.getQueryCache().findAll({ queryKey: key, exact: !argKey })) {
			if (own(query.queryKey)) resetQuery(query);
		}
	}

	#targetFor(arg: A): Target<T> {
		const { key, argKey, read } = this.#options;
		return {
			key: argKey ? [...key, { arg: argKey(arg) }] : key,
			input: arg,
			read: (previous, context) => read(previous, arg, context)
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
}
