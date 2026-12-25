// The one cache of what the app reads from the chain, the subgraph and the
// APIs: an entry for each key, which holds the value, the failure of its
// latest read and the read in progress, in $state, so whatever shows a key
// follows it with no observer between them. An entry decides what an ask of
// its key does (join the read in progress or replace it), and reads nothing
// on its own: a Web3Value asks.
//
// - Join or replace: a read in progress answers an ask only when it began
//   after the latest transaction that changes what is asked for (`since`),
//   and since the app last changed chains; one from before is replaced there
//   and then, and what it brings later is dropped. An ask for the value as it
//   is now (`anew`) is answered only by a read that began in the turn it is
//   asked in.
// - An ask is answered by the read it started or joined, or, once that one is
//   replaced, by the read that replaced it: whoever waits is never handed
//   what was held before.
// - A deadline: a read that hasn't settled in `config.readTimeoutMs` has failed,
//   so a read that never settles can't hold every ask after it.
// - One failure: that of the latest read that settled, kept while the next
//   one runs. A run of failures is logged once.
// - A read is handed a signal, aborted when the read is replaced, forgotten
//   or past its deadline, and, if the read took it, once nothing shows its
//   key: a read that heeds it stops sending requests.
// - A retry reads a failure again at `config.retryDelay` (5, 15, 45 s, then every
//   minute), while the tab is visible, until a read lands, for as long as
//   someone who wants it retried shows the key.

import { config } from './config.js';
import { report } from './contain.js';
import { changeCount } from './invalidation.js';
import { inThisTurn, thisTurn } from './turn.js';
import { chainChanges, noteAsked, type Block, type Pin } from './position.js';
import { poll } from './poll.js';
import { shareEqual } from './share.js';

/** What names a value: strings, numbers, bigints, booleans, nulls, and lists and plain objects of them */
export type CacheKey = readonly unknown[];

/**
 * A key as text, which is its value's identity in the cache: two keys hash
 * the same only when they hold the same strings, numbers, bigints, booleans,
 * nulls, and lists and plain objects of them, an address in whatever case it
 * was written. Each has text no value of
 * another type or shape has: a string is quoted and a bigint isn't (`5n`,
 * never `"5n"`), NaN and the infinities and an undefined in a list are their
 * own tokens (JSON made each null), and a plain object's properties are in
 * order of name, so the order they were written in doesn't matter, and one
 * that is undefined counts as absent. Anything else throws, as a key that
 * would share its value with another's. Takes any part of a key, so it reads
 * a key's lists and objects by calling itself.
 */
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function hashKey(value: unknown): string {
	switch (typeof value) {
		case 'string':
			// An address is the same one in any case
			return JSON.stringify(ADDRESS.test(value) ? value.toLowerCase() : value);
		case 'number':
			// -0 as 0; NaN, Infinity and -Infinity as they are written
			return Object.is(value, -0) ? '0' : String(value);
		case 'bigint':
			return `${value}n`;
		case 'boolean':
			return String(value);
		case 'undefined':
			return 'undefined';
		case 'object': {
			if (value === null) return 'null';
			if (Array.isArray(value)) return `[${value.map(hashKey).join(',')}]`;
			const prototype = Object.getPrototypeOf(value);
			if (prototype === Object.prototype || prototype === null) {
				const entries = Object.entries(value)
					.filter(([, field]) => field !== undefined)
					.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
				return `{${entries.map(([name, field]) => `${JSON.stringify(name)}:${hashKey(field)}`).join(',')}}`;
			}
			// A Date, a Map, a Set, a class: as JSON, every Map was {}
			throw refused(prototype?.constructor?.name ?? 'object');
		}
		default:
			throw refused(typeof value);
	}
}

// What a key was refused for: a key is what a value's `of` returns, a call's
// arguments, or what a shared request is named by
function refused(kind: string): TypeError {
	return new TypeError(
		`A key can't hold a ${kind}: only strings, numbers, bigints, booleans, null, and lists and plain objects of them`
	);
}

/**
 * What a read is handed. `signal` is aborted when the read is replaced (after
 * a transaction, or for other input), forgotten, or past its deadline. A read
 * that takes it is also stopped once nothing shows its key.
 */
export interface ReadContext {
	readonly signal: AbortSignal;
}

/**
 * How an ask ended: the read that answers it landed or failed; or the key
 * was emptied meanwhile, or left by everything that showed it (`dropped`)
 */
export type Outcome<T> =
	{ status: 'landed'; value: T } | { status: 'failed'; error: Error } | { status: 'dropped' };

/** What a value form hands back for how its ask ended: the value, or a rejection that says why there is none */
export function valueOf<T>(outcome: Outcome<T>, label: string): T {
	switch (outcome.status) {
		case 'landed':
			return outcome.value;
		case 'failed':
			throw outcome.error;
		case 'dropped':
			// The wait was cut short, as the platform says one that is
			throw new DOMException(`Failed to ${label}: forgotten meanwhile`, 'AbortError');
	}
}

/** What is asked of a key: how to read it, and under whose rules */
export interface Ask<T> {
	read: (previous: T | null, context: ReadContext) => Promise<T>;
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/**
	 * The count (`changeCount`) at the latest transaction that changed what is
	 * asked for (`invalidationCount`), or at the latest drop of the terms it is
	 * (`dropCount`): a read in progress that began before it is replaced
	 */
	since: number;
	/**
	 * Asked in order to act on the answer: a read in progress answers it only
	 * when it began in this turn (two asks at once meet one read). One from an
	 * earlier turn may have been answered by calls made before it began
	 * (calls.ts), and is replaced.
	 */
	anew?: boolean;
}

/** Who shows a key: whether its failure is to be read again, and how */
export interface Holder {
	retries(): boolean;
	askAgain(): void;
}

// A read in progress: when it began (as a count of invalidations and drops,
// one of changes of chain, and the turn), how to stop it, and what everyone
// waiting on it waits for
interface Reading<T> {
	changes: number;
	chainChanges: number;
	// What it asked the chain as it began (position.ts); null with nothing asked
	pin: Pin | null;
	turn: number;
	stop: AbortController;
	signalTaken: boolean;
	outcome: Promise<Outcome<T>>;
	settle: (outcome: Outcome<T>) => void;
}

// The read, or a failure once `config.readTimeoutMs` has passed without it, which
// `stop` is told of. A read stopped before then leaves no timer
function withDeadline<T>(read: Promise<T>, label: string, stop: AbortController): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			// The platform's own for a time limit, as `AbortSignal.timeout()` makes it
			const reason = new DOMException(
				`Failed to ${label}: no answer in ${config.readTimeoutMs / 1000} s`,
				'TimeoutError'
			);
			reject(reason);
			stop.abort(reason);
		}, config.readTimeoutMs);
		stop.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
		read.then(resolve, reject).finally(() => clearTimeout(timer));
	});
}

/** One key's value, and what is known of its reads */
export class Entry<T> {
	/** The value last read; undefined while none is held */
	value = $state.raw<T | undefined>(undefined);
	/** When `value` was read, in ms; 0 while none is held */
	updatedAt = $state.raw(0);
	/** Why the latest read that settled failed; null once one lands */
	failure = $state.raw<Error | null>(null);
	/** A read is in progress */
	reading = $state.raw(false);
	/** How many times it has changed hands: a read settled, or it was emptied */
	settles = $state.raw(0);
	/** The count of invalidations and drops when the read of `value` began: lower than the count at the latest that concerns it, the value is from before */
	changesSeen = 0;
	/**
	 * The block the read of `value` asked the chain at as it began (its
	 * number and its hash), which whatever it asked later was asked at too,
	 * or at a later one; null while no value is held, and for a read that
	 * began by asking the chain nothing
	 */
	block = $state.raw<Block | null>(null);

	#inProgress: Reading<T> | null = null;
	// Failures in a row: the first is logged, and each waits longer for its retry
	#failures = 0;
	readonly #holders = new Set<Holder>();
	#stopRetry: (() => void) | undefined;

	/**
	 * Read now, or join the read in progress, by the rules above. Resolves
	 * with how the read that answers it ended, one that replaced the read it
	 * joined included. Never rejects.
	 */
	ask(ask: Ask<T>): Promise<Outcome<T>> {
		const running = this.#inProgress;
		if (!running) return this.#start(ask).outcome;
		const asked = !ask.anew || inThisTurn(running.turn);
		const onThisChain = running.chainChanges === chainChanges();
		if (asked && onThisChain && running.changes >= ask.since) return running.outcome;
		const next = this.#start(ask);
		running.stop.abort(
			new DOMException(`Failed to ${ask.label}: replaced by a newer read`, 'AbortError')
		);
		// Whoever waits on the read replaced waits for its replacement
		void next.outcome.then(running.settle);
		return next.outcome;
	}

	/** Shown by `holder` from now on */
	hold(holder: Holder) {
		this.#holders.add(holder);
	}

	/**
	 * No longer shown by `holder`. Once nothing shows it, a read in progress
	 * that took its signal is stopped, which is no failure, and with
	 * `forgetUnshown` it is emptied: the next to ask for its key starts anew.
	 * It is emptied in place, since a value keeps the entry of the key it
	 * names, and stays the key's for as long as one does (`entryFor`).
	 */
	leave(holder: Holder, forgetUnshown: boolean) {
		this.#holders.delete(holder);
		if (!this.#wantsRetry()) this.#dropRetry();
		if (this.#holders.size > 0) return;
		if (forgetUnshown) {
			this.reset();
		} else if (this.#inProgress?.signalTaken) {
			this.#stopReading('nothing shows it any more');
		}
	}

	/** Empties it as if it had never been read: its value, a read in progress, its failure and the run it was in */
	reset() {
		this.#stopReading('forgotten');
		this.#dropRetry();
		this.#failures = 0;
		this.value = undefined;
		this.updatedAt = 0;
		this.block = null;
		this.failure = null;
		this.settles++;
		holding.delete(this as Entry<unknown>);
	}

	/**
	 * Holds `value` as what a read that began at `changesSeen` (a count of
	 * invalidations and drops), and asked the chain at `block` if it asked it
	 * at all, has just brought. An entry that holds a value is the
	 * cache's to keep, whether or not a value names its key
	 */
	put(value: T, changesSeen: number, block: Block | null = null) {
		this.value = value;
		this.changesSeen = changesSeen;
		this.block = block;
		this.updatedAt = Date.now();
		this.failure = null;
		holding.add(this as Entry<unknown>);
	}

	#start(ask: Ask<T>): Reading<T> {
		let settle!: (outcome: Outcome<T>) => void;
		const outcome = new Promise<Outcome<T>>((resolve) => (settle = resolve));
		const reading: Reading<T> = {
			changes: changeCount(),
			chainChanges: chainChanges(),
			pin: null,
			turn: thisTurn(),
			stop: new AbortController(),
			signalTaken: false,
			outcome,
			settle
		};
		this.#inProgress = reading;
		this.reading = true;
		const context: ReadContext = {
			get signal() {
				reading.signalTaken = true;
				return reading.stop.signal;
			}
		};
		const previous = this.value ?? null;
		// The read begins here, in the ask. One that throws as it starts
		// (parseEther on partial input) has failed like any other
		const { started: read, pin } = noteAsked(() => (async () => ask.read(previous, context))());
		reading.pin = pin;
		// What a read brings once it is no longer the key's is dropped: it was
		// replaced, forgotten, or stopped
		withDeadline(read, ask.label, reading.stop).then(
			(value) => {
				if (this.#inProgress !== reading) return;
				// The app turned to another chain while it ran, and may be back:
				// what it asked meanwhile was asked of the other chain, so it is
				// no value of the chain this key is kept under
				if (chainChanges() !== reading.chainChanges) this.#stopReading('the chain changed');
				else this.#land(reading, value);
			},
			(error: unknown) => {
				if (this.#inProgress === reading) this.#fail(reading, error, ask);
			}
		);
		return reading;
	}

	#land(reading: Reading<T>, value: T) {
		this.#inProgress = null;
		this.#failures = 0;
		this.#dropRetry();
		// An equal value read again keeps the object held
		const held = shareEqual(this.value, value);
		// Known by now: the calls it was asked for have been answered
		this.put(held, reading.changes, reading.pin?.known ?? null);
		this.reading = false;
		this.settles++;
		reading.settle({ status: 'landed', value: held });
	}

	#fail(reading: Reading<T>, thrown: unknown, ask: Ask<T>) {
		this.#inProgress = null;
		if (this.#failures === 0) report(`Failed to ${ask.label}:`, thrown);
		this.#failures++;
		// What a reader threw that is no Error is the cause of one
		const error =
			thrown instanceof Error ? thrown : new Error(`Failed to ${ask.label}`, { cause: thrown });
		this.failure = error;
		this.reading = false;
		this.settles++;
		this.#dropRetry();
		if (this.#wantsRetry()) this.#retryLater();
		reading.settle({ status: 'failed', error });
	}

	// The read in progress is the key's no more: it is told to stop, what it
	// brings is dropped, and whoever waits on it is let go
	#stopReading(why: string) {
		const reading = this.#inProgress;
		if (!reading) return;
		this.#inProgress = null;
		this.reading = false;
		reading.stop.abort(new DOMException(`Read stopped: ${why}`, 'AbortError'));
		reading.settle({ status: 'dropped' });
	}

	#wantsRetry(): boolean {
		for (const holder of this.#holders) if (holder.retries()) return true;
		return false;
	}

	// poll waits for a hidden tab to show; its first tick is the retry
	#retryLater() {
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			for (const holder of this.#holders) {
				if (holder.retries()) return holder.askAgain();
			}
		}, config.retryDelay(this.#failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}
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

/** What the value `read` brings for `args` on `chain` is kept under: the chain, the reader and its arguments */
export function valueKey(chain: number, read: object, args: readonly unknown[]): CacheKey {
	return [chain, readerKey(read), args];
}

// Every key that is named or holds a value, by its hash. An entry is its
// key's for as long as anything has it: the cache keeps one that holds a
// value (`holding`), for a visit back, and a value keeps the one it names. An
// entry that holds nothing and that no value names is let go of (the map
// holds it weakly), so a key typed past, or forgotten unshown, leaves nothing
// behind; whoever names the key next is given a new one, which is as empty.
// Nothing is taken out by hand: a value could then be left on an entry of its
// own, apart from whoever named the key next.
export const entries = new Map<string, WeakRef<Entry<unknown>>>();
const holding = new Set<Entry<unknown>>();
// Once an entry is collected its key leaves the map, unless it was named again
const collected = new FinalizationRegistry<string>((hash) => {
	if (!entries.get(hash)?.deref()) entries.delete(hash);
});

/** The entry of `key`, made when it is first asked for */
export function entryFor<T>(key: CacheKey): Entry<T> {
	const hash = hashKey(key);
	let entry = entries.get(hash)?.deref();
	if (!entry) {
		entry = new Entry<unknown>();
		entries.set(hash, new WeakRef(entry));
		collected.register(entry, hash);
	}
	return entry as Entry<T>;
}
