// A value that reads itself while something shows it. It is made from a
// reader, an async function anyone may call, and `of`, which says what the
// reader is called with, from whatever it reads (the connected account,
// another value, what a form holds). It names no key: it is kept under the
// chain the app reads, the reader and its arguments, which follow `of` as a
// $derived does, so the value is always the reader's for what `of` returns
// now, on the chain the app reads now, shown or not.
// While an effect reads it (a page's template, a component's $derived a page
// shows), it is read as it comes to be shown, for each new arguments, once a
// block, after a failure and after a transaction. Nothing asks it to: a page
// that shows it reads it, and one that doesn't reads nothing. A state object's value
// is one, and so is a component's (a balance, a fee preview, a quote).

import { tick, untrack } from 'svelte';
import type { Hex } from 'viem';
import { asOwnDerived, readByOwnDerived } from './ownDerived.js';
import {
	entryFor,
	valueKey,
	valueOf,
	type Ask,
	type Entry,
	type Holder,
	type Outcome,
	type CacheKey,
	type ReadContext
} from './cache.svelte.js';
import { dropCount, invalidationCount, onDrop, onInvalidate, type Tag } from './invalidation.js';
import { everyBlock } from './blockClock.js';
import { chainMoved } from './calls.js';
import { blockTimeOf, config } from './config.js';
import { poll } from './poll.js';
import { chainId, readBeginning, type Block } from './position.js';
import { Web3ReadError } from './web3ReadError.js';

/**
 * What a value alone can hand the reader it is made from (`readWith`): the
 * last value read for the same arguments (null before the first), and the
 * signal of this read (ReadContext)
 */
export interface ReaderContext<T> extends ReadContext {
	readonly previous: T | null;
}

/** A value is made from a reader (`read`, or `readWith`) and what it is called with (`of`) */
export interface Web3ValueOptions<T, Args extends readonly unknown[] = readonly unknown[]> {
	/** What a failure is logged as, `Failed to <label>:`, and the message of an `error` that was not an Error */
	label: string;
	/**
	 * The reader. The value is the reader's for the arguments `of` returns,
	 * and every value made from the same reader and arguments shares one read
	 * and is one value. It is read again once a block while shown and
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
	 * nothing to read (the value is null). Strings, numbers, bigints, booleans,
	 * nulls, and lists and plain objects of them, since they are what the
	 * value is kept under. The same arguments again read nothing, however the
	 * objects they were worked out from were rebuilt (a position that is read
	 * once a block).
	 */
	of: () => [...Args] | null;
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
	 * For a read too costly to repeat after every transaction (a walk of the
	 * chain, a request to the subgraph or an API): the kinds of data whose
	 * change reads it again (invalidation.ts), and no other transaction does.
	 * An empty list: none does. Left out, it is read again after any
	 * transaction, which no value can get wrong. Either way while it is shown;
	 * a transaction that lands while it is not is read as it comes to be shown
	 * again, and the value stays until the new one lands.
	 */
	invalidatedBy?: Tag | readonly Tag[];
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
	 * one it turned to: a value read for what is typed. `reading` is true
	 * while it waits, and that read answers a refresh, a period's tick or a
	 * transaction that comes meanwhile.
	 */
	debounce?: boolean;
	/**
	 * Show the value of the key before while the key turned to is read for
	 * the first time, until that read settles. Off, a key with no value shows
	 * none, so one account's balance is never shown against another's. A
	 * value that must be shown with the inputs it was read for carries them (a
	 * quote with its amount), since a kept one is not the inputs'.
	 */
	keepWhileLoading?: boolean;
	/**
	 * Its value is terms that are acted on and can stop holding with no
	 * transaction landed (a swap quote the market moved away from). When the
	 * app drops the tag (`drop`), the value is dropped at once and read again,
	 * where a transaction keeps it until the new one lands, so whoever acts
	 * next is never handed the same terms: shown or not, since what was read
	 * before the drop is told by its count.
	 */
	droppedBy?: Tag;
}

/**
 * Make it anywhere: as a state object's field, where it lives for the page and reads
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
export class Web3Value<T, Args extends readonly unknown[] = any> {
	readonly #options: Web3ValueOptions<T, any>;
	// What it is kept under now, and the read of it: the chain the app reads,
	// the reader and what `of` returns, so nothing outside the layer names a key
	readonly #wanted = $derived.by(
		(): {
			chainId: number;
			key: CacheKey;
			read: Ask<T>['read'];
		} | null => {
			const { read, readWith, of, label } = this.#options;
			if (!read && !readWith) throw new Error(`Failed to ${label}: no reader to read it with`);
			// A value `of` reads is read here for nobody: the effect that shows
			// this one calls `of` again, and shows it (ownDerived.ts)
			const args = asOwnDerived(null, of);
			if (!args) return null;
			const chain = chainId();
			if (read)
				return { chainId: chain, key: valueKey(chain, read, args), read: () => read(...args) };
			return {
				chainId: chain,
				key: valueKey(chain, readWith!, args),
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
		}
	);
	// The entry of the key named now; the same key again is the same entry
	readonly #entry = $derived.by(() => {
		const wanted = this.#wanted;
		return wanted ? entryFor<T>(wanted.key) : null;
	});
	readonly #updatedAt = $derived.by(() => {
		const entry = this.#entry;
		return entry && entry.updatedAt ? new Date(entry.updatedAt) : null;
	});
	// keepWhileLoading: what the key before showed, for the key named now to
	// show until its entry changes hands (a read of it settles, or it is
	// emptied). A $derived, so it is the key's in the same turn as the key
	// changes; the entry named before is kept beside it, since a $derived is
	// not handed what it was
	#before: {
		chainId: number;
		entry: Entry<T>;
		carry: { value: T; settles: number } | null;
	} | null = null;
	readonly #carry = $derived.by(() => {
		const entry = this.#entry;
		if (!this.#options.keepWhileLoading) return null;
		const before = this.#before;
		const chain = this.#wanted?.chainId;
		// Terms dropped since are not carried over, nor is what another chain held
		const held =
			before && before.chainId === chain && !untrack(() => this.#dropped(before.entry))
				? untrack(() => shownBy(before.entry, before.carry))
				: null;
		const carry =
			entry && held !== null ? { value: held, settles: untrack(() => entry.settles) } : null;
		this.#before = entry && chain !== undefined ? { chainId: chain, entry, carry } : null;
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
	// What it is to the entry it holds: its failure is read again on its own
	// (at 5, 15 and 45 s, then every minute, while it is shown, until a read
	// lands) when it has no period, which would read it again instead
	readonly #holder: Holder = {
		retries: () => this.#every === undefined,
		askAgain: () => void this.#read()
	};

	// One of the two readers is given: the type says so, which the interface can't
	constructor(options: Web3ValueOptions<T, Args> & ({ read: unknown } | { readWith: unknown })) {
		this.#options = options;
	}

	// Its period: its own (`Infinity`: none), or once a block
	get #every(): number | undefined {
		const { every = blockTimeOf(chainId()) } = this.#options;
		return every === Infinity ? undefined : every;
	}

	/** The value of the key named now; null until one lands, and with nothing to read */
	get current(): T | null {
		this.#shown();
		const entry = this.#entry;
		// Worked out for every key, so the next one finds what this one showed
		const carry = this.#carry;
		return entry && !this.#dropped(entry) ? shownBy(entry, carry) : null;
	}

	/**
	 * There is nothing to show yet, and a read is on its way: neither a value
	 * (of these arguments, or kept from the ones before) nor a failure. It is
	 * false while a value held is read again, once a block and after each
	 * transaction, and while a failure that stands is tried again, so what
	 * shows a spinner on it shows one once, never in place of a figure
	 */
	get loading(): boolean {
		return this.reading && this.updatedAt === null && this.current === null && this.error === null;
	}

	/**
	 * A read is in progress, waits for typing to stop, or is about to begin
	 * for whatever shows the value, whatever is held meanwhile: for a Retry
	 * that says it is at work, and what must wait for the figures on their way
	 */
	get reading(): boolean {
		this.#shown();
		const entry = this.#entry;
		return (
			(entry?.reading ?? false) || this.#waiting || (entry !== null && this.#aboutToRead(entry))
		);
	}

	/** Why the latest read that settled failed, kept while the next one runs; null once one lands, and for another key */
	get error(): Error | null {
		this.#shown();
		return this.#entry?.failure ?? null;
	}

	/** The chain `current` was read on; null while it is none, or a value kept from other arguments */
	get chainId(): number | null {
		this.#shown();
		const entry = this.#entry;
		return entry && entry.updatedAt && !this.#dropped(entry) ? this.#wanted!.chainId : null;
	}

	/**
	 * The number of the block `current` was read at: the one its read asked
	 * the chain at as it began, which every call made together with it names
	 * too. Null where `chainId` is, and for a value whose read began by asking
	 * the chain nothing (one read from the subgraph or an API)
	 */
	get blockNumber(): bigint | null {
		return this.#block()?.number ?? null;
	}

	/**
	 * The hash of that block, which says which block of that number it is:
	 * the calls named it, so `current` is of that block and of no other at
	 * its number. Null where `blockNumber` is
	 */
	get blockHash(): Hex | null {
		return this.#block()?.hash ?? null;
	}

	#block(): Block | null {
		this.#shown();
		const entry = this.#entry;
		return entry && !this.#dropped(entry) ? entry.block : null;
	}

	/** When `current` was read */
	get updatedAt(): Date | null {
		this.#shown();
		const entry = this.#entry;
		// Not in the $derived: a drop is counted, and nothing reactive says so
		return entry && !this.#dropped(entry) ? this.#updatedAt : null;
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
	 * The value as it is now, for whoever acts on it: what a read asked of the
	 * chain from now on brings. A read in progress answers it only when it
	 * began in this turn (a transaction's refreshes, a page's values as they
	 * come to be shown: asked together, they meet one read); one from an
	 * earlier turn is replaced, since calls made before it began may have
	 * answered it. Rejects with the read's failure, with nothing to read, and
	 * when the key is emptied while it waits.
	 */
	freshValue(): Promise<T> {
		// Asked inside another value's read as it begins, it would ask the
		// chain anew under the values read with that one, and replace a read
		// of this value in progress, which is then asked twice. Refused at
		// once, not as a rejection, which the read could take for a failure
		if (readBeginning())
			throw new Error(
				`${this.#options.label}: freshValue() inside another value's read. Name this value in that one's \`of\`, which reads it once it has landed, or take loadedValue()`
			);
		return this.#value(true);
	}

	/**
	 * The value held, however old, or, with none, what a read of it brings:
	 * the one in progress, or one it starts. Rejects as `freshValue` does.
	 */
	loadedValue(): Promise<T> {
		const entry = untrack(() => this.#entry);
		return entry && entry.updatedAt && !this.#dropped(entry)
			? Promise.resolve(entry.value as T)
			: this.#value(false);
	}

	// What a value form hands back: the value a read brings, or a rejection
	async #value(anew: boolean): Promise<T> {
		const { label, of } = this.#options;
		// The values `of` reads are asked first, in the same form: with nothing
		// showing them they hold what they last read, or nothing, and this one
		// would be read for that, or not at all. Again for as long as `of`
		// comes to read another (one it reads only once the first has landed).
		// With none, nothing is waited for, so two asks at once meet one read
		const asked = new Set<Source>();
		let failure: unknown;
		for (;;) {
			const sources = [...sourcesOf(of)].filter((source) => !asked.has(source));
			if (sources.length === 0) break;
			for (const source of sources) asked.add(source);
			const ended = await Promise.allSettled(
				sources.map((source) => (anew ? source.freshValue() : source.loadedValue()))
			);
			failure ??= ended.find((end) => end.status === 'rejected')?.reason;
		}
		// With nothing to read because a source could not be, its failure says why
		if (!untrack(() => this.#entry))
			throw (
				failure ?? new Web3ReadError('nothingAsked', `Failed to ${label}: nothing is asked for`)
			);
		// Asked of the chain, not answered by what a call was answered with
		// earlier in the block
		if (anew) chainMoved();
		return valueOf(await this.#read(anew), label);
	}

	// Counts the effect that is reading it: the first starts the showing, and
	// the last to go ends it. What counts is an effect (a page's template, an
	// $effect) and a $derived a component made, which goes with the component.
	// A $derived no effect owns (a state object's field, a class made in an
	// event handler) can't count: Svelte can't say whether an effect reads it
	// or a handler does, and its own `createSubscriber` counts both, the
	// handler's for good, so a value read so once would be read ever after. An
	// `$effect` can't be made in one, which is how this tells, and the value
	// refuses the read: it would be shown by nobody, and hold what it last
	// held through every block and transaction after, or stay current only for
	// as long as something else happened to show it. A figure worked out from
	// values outside a component is a Web3Derived. The layer's own $deriveds
	// read it there for whoever reads them (ownDerived.ts).
	//
	// Each reader's effect follows the key itself, rather than one effect in
	// a root of the value's own: a root made under the first reader stays its
	// child until that reader runs again, and when the key is the first thing
	// to change, Svelte runs a template first, cuts the root loose in the
	// middle of its pass over the effects, and never runs what was scheduled
	// in it (5.58). The value was then never read for a key that came after
	// none: a wallet connected on a page whose markup already showed it.
	#shown(): void {
		sources?.add(this);
		if (!$effect.tracking()) return;
		try {
			$effect(() => {
				if (this.#showing++ === 0) this.#stopShowing = untrack(() => this.#show());
				// `of`, read by an effect: a value it reads (the list this one's
				// reader is called with) is shown for as long as this one is
				void this.#options.of();
				this.#follow(this.#entry);
				// Once Svelte has run what is waiting (`tick`), so an effect that
				// runs again is counted anew before it is uncounted, and the
				// showing doesn't stop and start. A microtask later was too
				// soon for a component's $derived worked out again by a read
				// outside any effect (an event handler): its effects are made
				// then and run a flush later, after the uncounting, so a value
				// only it showed was left, forgotten and read again
				return () => void tick().then(() => this.#unshown());
			});
		} catch (thrown) {
			// No effect can be made here, so nothing is shown. In an effect's
			// teardown that is as it should be: what read it is leaving. In a
			// $derived no effect owns it is refused, unless the $derived is the
			// layer's own (Svelte's message is its code and a link in a
			// development build, and the link alone in production)
			if (!String(thrown).includes('effect_in_unowned_derived') || readByOwnDerived(this)) return;
			throw new Error(
				`Failed to ${this.#options.label}: read in a $derived no effect owns, which shows no value and would never read it again. Work the figure out in a Web3Derived, made from the values it reads`
			);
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
			this.#held?.leave(this.#holder, forgetUnshown);
			this.#held = entry;
			if (!entry) return;
			entry.hold(this.#holder);
			const fresh = this.#fresh(entry);
			if (!debounce) {
				if (!fresh) void this.#read();
			} else if (fresh) {
				this.#asked = entry;
			} else {
				// Read once typing has stopped: no other key named meanwhile.
				// Not asked for until then, also when it was before (typed past
				// and back): it counts as being read, and that read answers
				// what comes
				this.#asked = null;
				this.#wait = setTimeout(() => {
					this.#asked = entry;
					void this.#read();
				}, config.debounceMs);
			}
		});
	}

	// Shown, and turned to a key it does not hold yet, of which nothing fresh
	// is held: the effect that holds the key and reads it (`#follow`) runs
	// after the one that looks, so the first to look at a value, or at one
	// whose arguments have just changed, would else find it not being read,
	// with no value and no error, as one with nothing to read is
	#aboutToRead(entry: Entry<T>): boolean {
		return ($effect.tracking() || this.#showing > 0) && entry !== this.#held && !this.#fresh(entry);
	}

	// `refresh`, for whoever waits for what it reads (a transaction:
	// invalidation.ts). A read that waits for typing to stop reads on its own
	#bringUpToDate(): Promise<unknown> {
		return untrack(() => (this.#waiting ? Promise.resolve() : this.#read()));
	}

	// The terms it holds no longer hold: shown no more, not even until fresh
	// ones land, which nobody waits for
	#dropTerms() {
		untrack(() => this.#entry)?.reset();
		this.refresh();
	}

	// Untracked, so an effect that asks subscribes to nothing the read takes
	#read(anew = false): Promise<Outcome<T>> {
		return untrack(() => {
			const wanted = this.#wanted;
			const entry = this.#entry;
			if (!wanted || !entry) return Promise.resolve<Outcome<T>>({ status: 'dropped' });
			// Terms dropped while nothing showed it go as they do while shown
			// (`#dropTerms`), so the read is handed none of them either
			if (this.#droppedTerms(entry)) entry.reset();
			return entry.ask({ read: wanted.read, label: this.#options.label, since: this.#since, anew });
		});
	}

	// Shown from now until the stop it returns: read at its period and after a
	// transaction that changes it, and the key it holds is left at the end
	#show(): () => void {
		const { forgetUnshown = false, debounce, droppedBy, invalidatedBy } = this.#options;
		const every = this.#every;
		if (debounce) this.#asked = null;
		const tick = () => void this.#bringUpToDate();
		const stopPolling =
			every === undefined
				? undefined
				: every === blockTimeOf(chainId())
					? everyBlock(tick)
					: poll(tick, every);
		// After any transaction, unless it named the tags that change it
		const stopInvalidation = onInvalidate(invalidatedBy, () => this.#bringUpToDate());
		const stopDrops = droppedBy !== undefined && onDrop(droppedBy, () => this.#dropTerms());
		return () => {
			clearTimeout(this.#wait);
			this.#held?.leave(this.#holder, forgetUnshown);
			this.#held = null;
			stopPolling?.();
			stopInvalidation();
			if (stopDrops) stopDrops();
			this.#asked = undefined;
		};
	}

	// The count at the latest transaction that changes it (any, or one of the
	// tags it names), or at the latest drop of the terms it holds: what was
	// read before it is no longer the value
	get #since(): number {
		const { invalidatedBy, droppedBy } = this.#options;
		const invalidated = invalidationCount(invalidatedBy);
		return droppedBy === undefined ? invalidated : Math.max(invalidated, dropCount(droppedBy));
	}

	// Nothing to read as it comes to be shown: a value is held that is young
	// enough, was read after the latest transaction that changes it and the
	// latest drop of its terms, and no read has failed since
	#fresh(entry: Entry<T>): boolean {
		if (entry.failure) return false;
		const freshFor = this.#options.freshFor ?? this.#every ?? 0;
		return (
			entry.updatedAt > 0 &&
			Date.now() - entry.updatedAt < freshFor &&
			entry.changesSeen >= this.#since
		);
	}

	// Shows nothing: a value that is acted on while its failure stands, and
	// terms that were dropped
	#dropped(entry: Entry<T>): boolean {
		return (!!this.#options.dropOnFailure && entry.failure !== null) || this.#droppedTerms(entry);
	}

	// It holds terms read before the latest drop of them. A drop while it is
	// shown empties the entry at once (`#dropTerms`); this is the one that
	// came while nothing showed it, when it is registered for none
	#droppedTerms(entry: Entry<T>): boolean {
		const { droppedBy } = this.#options;
		return (
			droppedBy !== undefined && entry.updatedAt > 0 && entry.changesSeen < dropCount(droppedBy)
		);
	}
}

// The values read while a value form runs an `of` (`sourcesOf`), which it
// asks before the value itself; null while none does. One that a source's
// own `of` reads may be among them: asked twice in one turn, it is read once
let sources: Set<Source> | null = null;

// What a value form asks of a value `of` reads: its own two forms
interface Source {
	freshValue(): Promise<unknown>;
	loadedValue(): Promise<unknown>;
}

// The values `of` reads, as it runs now: for nobody, so it shows none
function sourcesOf(of: () => unknown): Set<Source> {
	const found = (sources = new Set());
	try {
		untrack(of);
		return found;
	} finally {
		sources = null;
	}
}

// What an entry shows: its value, or, while it has none, what the key before
// showed (`carry`), until the entry changes hands or a read of it fails
function shownBy<T>(entry: Entry<T>, carry: { value: T; settles: number } | null): T | null {
	if (entry.value !== undefined) return entry.value;
	return carry && carry.settles === entry.settles && !entry.failure ? carry.value : null;
}
