// A value that names its own key and reads itself while something shows it.
// Its `source` says what is read, from whatever it reads (the connected
// account, another value, what a form holds): the key follows it as a $derived
// does, so the value is always the one of the key named now, shown or not.
// While an effect reads it (a page's template, a component's $derived a page
// shows), it is read as it comes to be shown, for each new key, at its period,
// after a failure and after a transaction that changes it. Nothing asks it to:
// a page that shows it reads it, and one that doesn't reads nothing. A store's
// value is one, and so is a component's (a balance, a fee preview, a quote).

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
import { DATA_TAGS, invalidationCount, onInvalidate, type DataTag } from './invalidation.js';
import { everyBlock } from './blockClock.js';
import { chainMoved } from './calls.js';
import { config } from './config.js';
import { poll } from './poll.js';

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

// What a reader's values are kept under: a name of its own that nobody
// wrote, so no value made from a reader names a key
const readers = new WeakMap<object, string>();
let readersSeen = 0;

function readerKey(read: object): string {
	let key = readers.get(read);
	if (key === undefined) {
		key = `reader#${readersSeen++}`;
		readers.set(read, key);
	}
	return key;
}

// Every transaction of the app's: a value made from a reader is read again
// after any of them. `quotes` is no transaction (invalidation.ts)
const ANY_TRANSACTION = DATA_TAGS.filter((tag) => tag !== 'quotes');

/**
 * What a value alone can hand the reader it is made from (`readWith`): the
 * last value read for the same arguments (null before the first), and the
 * signal of this read (ReadContext)
 */
export interface ReaderContext<T> extends ReadContext {
	readonly previous: T | null;
}

/** A value is made from a reader and what it is called with (`read`, `of`), or, until every one is, from a `source` that names a key by hand */
export interface Web3ValueOptions<T, Args extends readonly unknown[] = readonly unknown[]> {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/**
	 * A reader, with `of`: no key is named. The value is the reader's for the
	 * arguments `of` returns, and every value made from the same reader and
	 * arguments shares one read. It is read again once a block while shown and
	 * after any transaction, unless it names a period of its own (a reader too
	 * heavy for every block: a slower `every`, or `Infinity` for none, which
	 * leaves it read as it comes to be shown, after a transaction and after a
	 * failure). What the reader asks of the chain is answered by
	 * the call (calls.ts), so two readers that make the same call show the
	 * same answer. The reader is the function a flow calls too.
	 */
	read?: (...args: Args) => Promise<T>;
	/**
	 * In place of `read`, for a reader that wants what only its value can
	 * hand it: called with the context first, then its arguments. A reader
	 * given as `read` is called with its arguments and nothing else, as a
	 * flow calls it.
	 */
	readWith?: (context: ReaderContext<T>, ...args: Args) => Promise<T>;
	/**
	 * Tracked as a $derived is: what the reader is called with, or null with
	 * nothing to read. Strings, numbers, bigints, booleans, nulls, and lists
	 * and plain objects of them, since they are what the value is kept under.
	 */
	of?: () => [...Args] | null;
	/**
	 * Tracked as a $derived is: reads its inputs and returns null (nothing to
	 * read: the value is null) or the key that names them and the read. The
	 * same key again reads nothing, however the objects it was worked out from
	 * were rebuilt (the loan, read once a block), and every value with the key
	 * shares one read, so a key that two of them name comes from one function.
	 */
	source?: () => KeyedRead<T> | null;
	/**
	 * Read again at this period while it is shown and the tab is visible (on
	 * the block clock's beat for the block time). A figure that moves on its
	 * own (a debt accruing interest) is read inside the read, and the period
	 * takes it again.
	 */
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
	/**
	 * Forget a key's value once nothing shows it: a fee, a preview or a quote
	 * for what was typed in, which the next visit must not show as current.
	 * Off, the value stays for a visit back to the same key, which shows it at
	 * once while it is read again.
	 */
	forgetUnshown?: boolean;
	/**
	 * Wait for the key to stop changing (`config.debounceMs`) before reading
	 * one it turned to: a value read for what is typed. `loading` is true
	 * while it waits, and that read answers a refresh, a period's tick or a
	 * transaction that comes meanwhile.
	 */
	debounce?: boolean;
	/**
	 * Show the value of the key before while the key turned to is read for
	 * the first time, until that read settles. Off, a key with no value shows
	 * none, so one account's balance is never shown against another's. A
	 * value paired with its inputs carries them (MatchedQuote, a redemption's
	 * simulation), since a kept one is not the inputs'.
	 */
	keepWhileLoading?: boolean;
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
 * Make it anywhere: as a store's field, where it lives for the page and reads
 * only while a page shows it, or in a component or a model of one, where it
 * is read for what the component holds.
 *
 *     #rewards = new Web3Value({
 *       label: 'load staking rewards',
 *       read: readStakingRewards,
 *       of: () => (wallet.address ? [wallet.address] : null)
 *     });
 */
// `Args` is checked as the value is made (`of` against `read`) and kept by
// nothing: a value is passed around by what it holds, whatever its reader is
// called with, so two values of one type are one type (`any`)
export class Web3Value<T, Args extends readonly unknown[] = any> implements Holder {
	readonly #options: Web3ValueOptions<T, any>;
	readonly #wanted = $derived.by((): KeyedRead<T> | null => {
		const { source, read, readWith, of, label } = this.#options;
		if (source) return source();
		if (!of || !(read ?? readWith))
			throw new Error(`Failed to ${label}: no reader to read it with`);
		const args = of();
		if (!args) return null;
		if (read) return { key: [readerKey(read), args], read: () => read(...args) };
		return {
			key: [readerKey(readWith!), args],
			read: (previous, context) =>
				readWith!(
					{
						previous,
						// As the reader takes it: one that never does is not stopped
						get signal() {
							return context.signal;
						}
					},
					...args
				)
		};
	});
	// The entry of the key named now; the same key again is the same entry
	readonly #entry = $derived.by(() => {
		const wanted = this.#wanted;
		return wanted ? entryFor<T>(wanted.key) : null;
	});
	readonly #updatedAt = $derived.by(() => {
		const entry = this.#entry;
		return entry && entry.updatedAt && !this.#dropped(entry) ? new Date(entry.updatedAt) : null;
	});
	// keepWhileLoading: what the key before showed, for the key named now to
	// show until its entry changes hands (a read of it settles, or it is
	// emptied). A $derived, so it is the key's in the same turn as the key
	// changes; the entry named before is kept beside it, since a $derived is
	// not handed what it was
	#before: { entry: Entry<T>; carry: { value: T; settles: number } | null } | null = null;
	readonly #carry = $derived.by(() => {
		const entry = this.#entry;
		if (!this.#options.keepWhileLoading) return null;
		const before = this.#before;
		const held = before ? untrack(() => shownBy(before.entry, before.carry)) : null;
		const carry =
			entry && held !== null ? { value: held, settles: untrack(() => entry.settles) } : null;
		this.#before = entry && { entry, carry };
		return carry;
	});
	// debounce: the entry whose read was asked for since it was turned to
	// (null: none yet), while it is shown; undefined while it is not. A key
	// named now that is not it waits for typing to stop
	#asked = $state.raw<Entry<T> | null | undefined>(undefined);
	readonly #waiting = $derived(
		this.#asked !== undefined && this.#entry !== null && this.#asked !== this.#entry
	);
	#wait: ReturnType<typeof setTimeout> | undefined;
	// The effects that read it now, the stop of the showing they started, and
	// the entry held for them: left as the key turns to another, and at the end
	#showing = 0;
	#stopShowing: (() => void) | undefined;
	#held: Entry<T> | null = null;

	constructor(options: Web3ValueOptions<T, Args>) {
		this.#options = options;
	}

	// Made from a reader, and not from a `source` that names a key
	get #fromReader(): boolean {
		return this.#options.source === undefined;
	}

	// Its period: its own (`Infinity`: none), or once a block for one made from a reader
	get #every(): number | undefined {
		const { every } = this.#options;
		if (every === Infinity) return undefined;
		return every ?? (this.#fromReader ? config.blockTimeMs : undefined);
	}

	/** The value of the key named now; null until one lands, and with nothing to read */
	get current(): T | null {
		this.#shown();
		const entry = this.#entry;
		// Worked out for every key, so the next one finds what this one showed
		const carry = this.#carry;
		return entry && !this.#dropped(entry) ? shownBy(entry, carry) : null;
	}

	/** A read is in progress, or waits for typing to stop */
	get loading(): boolean {
		this.#shown();
		return (this.#entry?.loading ?? false) || this.#waiting;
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

	/**
	 * Whether its failure is read again on its own (Holder): at 5, 15 and
	 * 45 s, then every minute, while it is shown, until a read lands. A value
	 * with a period is read again at its period instead
	 */
	get retry(): boolean {
		return this.#every === undefined;
	}

	/** The retry of a failure that stands (Holder) */
	askAgain(): void {
		void this.#read();
	}

	/**
	 * Read it again now, without waiting, shown or not: an alert's Retry. A
	 * read in progress that began after the latest transaction answers it, and
	 * so does one that waits for typing to stop. A failure shows on `error`.
	 */
	refresh(): void {
		// Asked of the chain anew, not answered by what a call was answered
		// with a moment ago
		chainMoved();
		void this.#bringUpToDate();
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
		// As it is now: asked of the chain, not answered by what a call was
		// answered with earlier in the block
		chainMoved();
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
				void (this.#options.source ?? this.#options.of)?.();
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
		const { forgetUnshown = false, debounce } = this.#options;
		untrack(() => {
			if (entry === this.#held) return;
			clearTimeout(this.#wait);
			// What the key turned to keeps of the one before is worked out
			// before that one is emptied: another effect that reads the value
			// may run after this one
			void this.#carry;
			this.#held?.leave(this, forgetUnshown);
			this.#held = entry;
			if (!entry) return;
			entry.hold(this);
			const fresh = this.#fresh(entry);
			if (!debounce) {
				if (!fresh) void this.#read();
			} else if (fresh) {
				this.#asked = entry;
			} else {
				// Read once typing has stopped: no other key named meanwhile
				this.#wait = setTimeout(() => {
					this.#asked = entry;
					void this.#read();
				}, config.debounceMs);
			}
		});
	}

	// `refresh`, for whoever waits for what it reads (a transaction:
	// invalidation.ts). A read that waits for typing to stop reads on its own
	#bringUpToDate(): Promise<unknown> {
		return untrack(() => (this.#waiting ? Promise.resolve() : this.#read()));
	}

	// The terms it holds reverted: shown no more, not even until fresh ones
	// land, which nobody waits for (txContext doesn't)
	#dropTerms() {
		untrack(() => this.#entry)?.reset();
		this.refresh();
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
		const { forgetUnshown = false, debounce, quoteBound } = this.#options;
		const every = this.#every;
		const invalidatedBy = this.#fromReader ? ANY_TRANSACTION : this.#options.invalidatedBy;
		if (debounce) this.#asked = null;
		const tick = () => void this.#bringUpToDate();
		const stopPolling =
			every === undefined
				? undefined
				: every === config.blockTimeMs
					? everyBlock(tick)
					: poll(tick, every);
		const stopInvalidation =
			invalidatedBy && onInvalidate(invalidatedBy, () => this.#bringUpToDate());
		const stopQuotes = quoteBound && onInvalidate('quotes', () => this.#dropTerms());
		return () => {
			clearTimeout(this.#wait);
			this.#held?.leave(this, forgetUnshown);
			this.#held = null;
			stopPolling?.();
			stopInvalidation?.();
			if (stopQuotes) stopQuotes();
			this.#asked = undefined;
		};
	}

	// Nothing to read as it comes to be shown: a value is held that is young
	// enough, was read after the latest transaction, and no read has failed since
	#fresh(entry: Entry<T>): boolean {
		if (entry.failure) return false;
		const freshFor = this.#options.freshFor ?? this.#every ?? 0;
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

// What an entry shows: its value, or, while it has none, what the key before
// showed (`carry`), until the entry changes hands or a read of it fails
function shownBy<T>(entry: Entry<T>, carry: { value: T; settles: number } | null): T | null {
	if (entry.value !== undefined) return entry.value;
	return carry && carry.settles === entry.settles && !entry.failure ? carry.value : null;
}
