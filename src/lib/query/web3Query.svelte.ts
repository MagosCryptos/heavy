// A store's value: asked for under a key, shared by everything that asks for
// that key, and kept for the life of the page. It is read in one of two
// regimes, each asked in two forms: fresh (`refresh` starts a read,
// `freshValue` waits for its value) and loaded (`ensureLoaded` reads unless a
// value is held, `loadedValue` waits for one). It is also read at a period
// while a page keeps it fresh (`keepFresh`), and after a transaction that
// changes it once it has been asked for; `forget` empties it. A component's
// value is a Web3Resource.

import { untrack } from 'svelte';
import type { QueryKey } from '@tanstack/query-core';
import { QueryCore, resetQuery, type ReadContext, type Target } from './core.svelte.js';
import { queryClient } from './cache.js';
import { onInvalidate, type DataTag } from './invalidation.js';
import { everyBlock } from './blockClock.svelte.js';
import { poll } from './poll.js';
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
	 * `current` is the one last asked for, and a read that lands for another is
	 * kept for it, never shown as this one's. Nothing is read, or kept fresh,
	 * until an ask names one. Without it, one key is asked changing questions
	 * (the rows a check is for), and a read in progress answers only an
	 * argument of the same fields.
	 */
	argKey?: (arg: A) => string;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), once it has been asked for, a failed read included, or
	 * while a page keeps it fresh (`keepFresh`). The value stays until the new
	 * one lands.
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

/** What every ask takes: the argument, for a value read for something; nothing otherwise */
type Ask<A> = [A] extends [never] ? [] : [arg: A];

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
	// The period each `keepFresh` asked for, until its stop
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
			onInvalidate(tags, () => (this.#asked || this.#periods.size > 0 ? this.read() : undefined));
		}
	}

	/**
	 * Bring the value up to date, without waiting: read now, or join the read
	 * in progress when it began after the latest transaction landed and for the
	 * same argument. The value stays until the new one lands, and stays if the
	 * read fails, which `error` shows. For a value read for something, `arg`
	 * names it, and `current` shows its value from now on. Untracked, so a page
	 * that calls it from an $effect isn't run again each time a value lands.
	 */
	refresh(...arg: Ask<A>): void {
		untrack(() => {
			this.#ask(arg);
			void this.read();
		});
	}

	/**
	 * The value as it is now: what a read that began after the latest
	 * transaction landed brings, the one in progress if it did, or one it
	 * starts. A read that replaces the one it waits on answers it instead.
	 * Rejects with that read's failure, and when the value is forgotten while
	 * it waits. Asks for `arg` as `refresh` does.
	 */
	freshValue(...arg: Ask<A>): Promise<T> {
		return untrack(() => {
			this.#ask(arg);
			return this.valueOf();
		});
	}

	/**
	 * Read it unless a value is held (one read and still standing, null
	 * included), for a page that shows a value nobody else may have read yet,
	 * without waiting. A read in progress is joined, and a failure is read
	 * again, unless a retry is set for it (`retry`), which keeps its own
	 * schedule. Asks for `arg` as `refresh` does. Untracked, so an effect that
	 * calls it runs once, not again as a read lands or fails.
	 */
	ensureLoaded(...arg: Ask<A>): void {
		untrack(() => {
			this.#ask(arg);
			if (this.updatedAt === null && !this.retrying) void this.read();
		});
	}

	/**
	 * The value held, however old, or, with none, the value as it is now
	 * (`freshValue`). Asks for `arg` as `refresh` does.
	 */
	loadedValue(...arg: Ask<A>): Promise<T> {
		return untrack(() => {
			this.#ask(arg);
			return this.updatedAt !== null ? Promise.resolve(this.current as T) : this.valueOf();
		});
	}

	/**
	 * Keeps the value fresh: reads now unless a value younger than `intervalMs`
	 * is held, then every `intervalMs` while the tab is visible (on the block
	 * clock's beat for `BLOCK_TIME_MS`), or at the shortest period another
	 * call asked for, for the argument last asked for. Returns the stop, which
	 * ends this call's period only; calling it again does nothing.
	 */
	keepFresh(intervalMs: number): () => void {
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

	// Asked for from now on: for a value read for something, the argument
	// given, which `current` then shows
	#ask(arg: Ask<A>) {
		if (arg.length > 0) this.select(this.#targetFor(arg[0] as A));
		if (this.target) this.#asked = true;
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
