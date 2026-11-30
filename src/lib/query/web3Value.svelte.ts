// A value that names its own key and reads itself while something shows it.
// Its `source` says what is read, from whatever it reads (the connected
// account, another value): the key follows it as a $derived does, so the value
// is always the one of the key named now, shown or not. While an effect reads
// it (a page's template, a component's $derived a page shows), it is read as it comes to
// be shown, for each new key, at its period, after a failure and after a
// transaction that changes it. Nothing asks it to: a page that shows it reads
// it, and one that doesn't reads nothing.

import { untrack } from 'svelte';
import {
	entryFor,
	valueOf,
	type Entry,
	type Holder,
	type Outcome,
	type QueryKey,
	type ReadContext
} from './cache.svelte.js';
import { invalidationCount, onInvalidate, type DataTag } from './invalidation.js';
import { everyBlock } from './blockClock.svelte.js';
import { poll } from './poll.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * What a value is read for, named as a key, and how to read it. `previous` is
 * the last value read for this key (null before the first), never another
 * key's. `signal` is aborted when the read is replaced, past its deadline, or
 * no longer shown by anything, for a read that can stop (ReadContext).
 */
export interface KeyedRead<T> {
	key: QueryKey;
	read: (previous: NoInfer<T> | null, context: ReadContext) => Promise<T>;
}

export interface Web3ValueOptions<T> {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/**
	 * Tracked as a $derived is: reads its inputs and returns null (nothing to
	 * read: the value is null) or the key that names them and the read. The
	 * same key again reads nothing, and every value with the key shares one
	 * read, so a key that two of them name comes from one function.
	 */
	source: () => KeyedRead<T> | null;
	/** Read again at this period while it is shown and the tab is visible (on the block clock's beat for `BLOCK_TIME_MS`) */
	every?: number;
	/**
	 * A value younger than this is not read again as it comes to be shown: the
	 * period by default, and with none every showing reads (0). `Infinity`
	 * reads once, and again only after a transaction or a failure.
	 */
	freshFor?: number;
	/**
	 * Read again when a transaction changes any of these kinds of data
	 * (invalidation.ts), while it is shown; one that lands while it is not is
	 * read as it comes to be shown again. The value stays until the new one
	 * lands.
	 */
	invalidatedBy?: DataTag | readonly DataTag[];
	/**
	 * For a value that is acted on and must not be older than the chain: a
	 * failed read leaves `current` (and `updatedAt`) null until a read lands,
	 * instead of the last value
	 */
	dropOnFailure?: boolean;
	/** After a failure, read again at 5, 15 and 45 s, then every minute, while it is shown, until one lands */
	retry?: boolean;
	/** Forget a key's value once nothing shows it */
	forgetUnshown?: boolean;
}

/**
 * Make it anywhere: as a store's field, where it lives for the page and reads
 * only while a page shows it, or in a component.
 *
 *     #earn = new Web3Value({
 *       label: 'fetch earn positions',
 *       source: () => (wallet.address ? earnPositionsOf(wallet.address) : null),
 *       every: BLOCK_TIME_MS,
 *       invalidatedBy: 'earn'
 *     });
 */
export class Web3Value<T> implements Holder {
	readonly #options: Web3ValueOptions<T>;
	readonly #wanted = $derived.by(() => this.#options.source());
	// The entry of the key named now; the same key again is the same entry
	readonly #entry = $derived.by(() => {
		const wanted = this.#wanted;
		return wanted ? entryFor<T>(wanted.key) : null;
	});
	readonly #updatedAt = $derived.by(() => {
		const entry = this.#entry;
		return entry && entry.updatedAt && !this.#dropped(entry) ? new Date(entry.updatedAt) : null;
	});
	// The effects that read it now, the stop of the showing they started, and
	// the entry held for them: left as the key turns to another, and at the end
	#showing = 0;
	#stopShowing: (() => void) | undefined;
	#held: Entry<T> | null = null;

	constructor(options: Web3ValueOptions<T>) {
		this.#options = options;
	}

	/** The value of the key named now; null until one lands, and with nothing to read */
	get current(): T | null {
		this.#shown();
		const entry = this.#entry;
		return entry && !this.#dropped(entry) ? (entry.value ?? null) : null;
	}

	/** A read is in progress */
	get loading(): boolean {
		this.#shown();
		return this.#entry?.loading ?? false;
	}

	/** Why the latest read that settled failed, kept while the next one runs; null once one lands, and for another key */
	get error(): Error | null {
		this.#shown();
		return this.#entry?.failure ?? null;
	}

	/** When `current` was read */
	get updatedAt(): Date | null {
		this.#shown();
		return this.#updatedAt;
	}

	/** Whether its failure is read again on its own (Holder) */
	get retry(): boolean {
		return this.#options.retry ?? false;
	}

	/** The retry of a failure that stands (Holder) */
	askAgain(): void {
		void this.#read();
	}

	/**
	 * Read it again now, without waiting, shown or not: an alert's Retry. A
	 * read in progress that began after the latest transaction answers it. A
	 * failure shows on `error`.
	 */
	refresh(): void {
		void this.#read();
	}

	/**
	 * The value as it is now: what a read that began after the latest
	 * transaction landed brings, the one in progress if it did, or one it
	 * starts. Rejects with that read's failure, with nothing to read, and when
	 * the key is emptied while it waits.
	 */
	async freshValue(): Promise<T> {
		const { label } = this.#options;
		if (!untrack(() => this.#entry)) throw new Error(`Failed to ${label}: nothing is asked for`);
		return valueOf(await this.#read(), label);
	}

	/** The value held, however old, or, with none, the value as it is now (`freshValue`) */
	loadedValue(): Promise<T> {
		const entry = untrack(() => this.#entry);
		return entry && entry.updatedAt && !this.#dropped(entry)
			? Promise.resolve(entry.value as T)
			: this.freshValue();
	}

	// Counts the effect that is reading it: the first starts the showing, and
	// the last to go ends it. What counts is an effect (a page's template, an
	// $effect) and a $derived a component made, which goes with the component.
	// A $derived no effect owns, a store's field, counts for nothing: Svelte
	// can't say whether an effect reads it or an event handler does, and its
	// own `createSubscriber` counts both, the handler's for good, so a value
	// read so once would be read ever after. An `$effect` can't be made in
	// one, which is how this tells; a store hands its pages getters, and puts
	// one that reads the value in front of a $derived it needs
	// (`get rows() { void this.#list.current; return this.#rows; }`).
	//
	// Each reader's effect follows the key itself, rather than one effect in
	// a root of the value's own: a root made under the first reader stays its
	// child until that reader runs again, and when the key is the first thing
	// to change, Svelte runs a template first, cuts the root loose in the
	// middle of its pass over the effects, and never runs what was scheduled
	// in it (5.58). The value was then never read for a key that came after
	// none: a wallet connected on a page whose markup already showed it.
	#shown(): void {
		if (!$effect.tracking()) return;
		try {
			$effect(() => {
				if (this.#showing++ === 0) this.#stopShowing = untrack(() => this.#show());
				// The source, read by an effect: a value it reads (the list this
				// one's key is made from) is shown for as long as this one is
				void this.#options.source();
				this.#follow(this.#entry);
				// A microtask later, so an effect that runs again is counted anew
				// before it is uncounted, and the showing doesn't stop and start
				return () => queueMicrotask(() => this.#unshown());
			});
		} catch {
			// A $derived no effect owns: it shows nothing
		}
	}

	#unshown() {
		if (--this.#showing > 0) return;
		this.#stopShowing?.();
		this.#stopShowing = undefined;
	}

	// The key named now is held, and read unless a fresh value of it is held
	// already; the one before is left. Whichever reader's effect comes first
	// after a change does it, and the others find it done
	#follow(entry: Entry<T> | null) {
		untrack(() => {
			if (entry === this.#held) return;
			this.#held?.leave(this, this.#options.forgetUnshown ?? false);
			this.#held = entry;
			if (!entry) return;
			entry.hold(this);
			if (!this.#fresh(entry)) void this.#read();
		});
	}

	// Untracked, so an effect that asks subscribes to nothing the read takes
	#read(): Promise<Outcome<T>> {
		return untrack(() => {
			const wanted = this.#wanted;
			const entry = this.#entry;
			if (!wanted || !entry) return Promise.resolve<Outcome<T>>({ status: 'dropped' });
			return entry.ask({
				read: wanted.read,
				label: this.#options.label,
				share: true
			});
		});
	}

	// Shown from now until the stop it returns: read at its period and after a
	// transaction that changes it, and the key it holds is left at the end
	#show(): () => void {
		const { every, invalidatedBy, forgetUnshown = false } = this.#options;
		const tick = () => void this.#read();
		const stopPolling =
			every === undefined
				? undefined
				: every === BLOCK_TIME_MS
					? everyBlock(tick)
					: poll(tick, every);
		const stopInvalidation = invalidatedBy && onInvalidate(invalidatedBy, () => this.#read());
		return () => {
			this.#held?.leave(this, forgetUnshown);
			this.#held = null;
			stopPolling?.();
			stopInvalidation?.();
		};
	}

	// Nothing to read as it comes to be shown: a value is held that is young
	// enough, was read after the latest transaction, and no read has failed since
	#fresh(entry: Entry<T>): boolean {
		if (entry.failure) return false;
		const freshFor = this.#options.freshFor ?? this.#options.every ?? 0;
		return (
			entry.updatedAt > 0 &&
			Date.now() - entry.updatedAt < freshFor &&
			entry.asOf === invalidationCount()
		);
	}

	// A value that is acted on shows nothing while its failure stands
	#dropped(entry: Entry<T>): boolean {
		return !!this.#options.dropOnFailure && entry.failure !== null;
	}
}
