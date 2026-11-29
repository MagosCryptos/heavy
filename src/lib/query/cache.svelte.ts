// The one cache of what the app reads from the chain, the subgraph and the
// APIs: an entry for each key, which holds the value, the failure of its
// latest read and the read in progress, in $state, so whatever shows a key
// follows it with no observer between them. An entry decides what an ask of
// its key does (join the read in progress or replace it), and reads nothing
// on its own: a Web3Query or a Web3Resource asks (core.svelte.ts).
//
// - Join or replace: a read in progress answers an ask only when it began
//   after the latest transaction landed, for the same input; any other is
//   replaced there and then, and what it brings later is dropped.
// - An ask is answered by the read it started or joined, or, once that one is
//   replaced for the same question, by the read that replaced it: whoever
//   waits is never handed what was held before.
// - A deadline: a read that hasn't settled in `READ_TIMEOUT_MS` has failed,
//   so a read that never settles can't hold every ask after it.
// - One failure: that of the latest read that settled, kept while the next
//   one runs. A run of failures is logged once.
// - A read is handed a signal, aborted when the read is replaced, forgotten
//   or past its deadline, and, if the read took it, once nothing shows its
//   key: a read that heeds it stops sending requests.
// - A retry reads a failure again at `retryDelay` (5, 15, 45 s, then every
//   minute), while the tab is visible, until a read lands, for as long as
//   someone who wants it retried shows the key.

import { invalidationCount } from './invalidation.js';
import { poll } from './poll.js';
import { shareEqual } from './share.js';
import { READ_TIMEOUT_MS, retryDelay } from '#lib/utils/timing.js';

/** What names a value: strings, numbers, bigints, booleans, nulls, and lists and plain objects of them */
export type QueryKey = readonly unknown[];

/**
 * A key as text, which is its value's identity in the cache: two keys hash
 * the same only when they hold the same strings, numbers, bigints, booleans,
 * nulls, and lists and plain objects of them. Each has text no value of
 * another type or shape has: a string is quoted and a bigint isn't (`5n`,
 * never `"5n"`), NaN and the infinities and an undefined in a list are their
 * own tokens (JSON made each null), and a plain object's properties are in
 * order of name, so the order they were written in doesn't matter, and one
 * that is undefined counts as absent. Anything else throws, as a key that
 * would share its value with another's. Takes any part of a key, so it reads
 * a key's lists and objects by calling itself.
 */
export function hashKey(value: unknown): string {
	switch (typeof value) {
		case 'string':
			return JSON.stringify(value);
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
			throw new TypeError(`A query key can't hold a ${prototype?.constructor?.name ?? 'object'}`);
		}
		default:
			throw new TypeError(`A query key can't hold a ${typeof value}`);
	}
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
 * was emptied meanwhile, or left by everything that showed it (`dropped`);
 * or what was asked of the key changed, and the read for the old question
 * went with it (`superseded`)
 */
export type Outcome<T> =
	| { status: 'landed'; value: T }
	| { status: 'failed'; error: Error }
	| { status: 'dropped' }
	| { status: 'superseded' };

/** What a value form hands back for how its ask ended: the value, or a rejection that says why there is none */
export function valueOf<T>(outcome: Outcome<T>, label: string): T {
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

/** What is asked of a key: how to read it, for what input, and under whose rules */
export interface Ask<T> {
	read: (previous: T | null, context: ReadContext) => Promise<T>;
	/** What the read is for, where the key doesn't say: a read in progress answers only one with the same fields */
	input: unknown;
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/** An equal value read again keeps the object held */
	share: boolean;
}

/** Who shows a key: whether its failure is to be read again, and how */
export interface Holder {
	readonly retry: boolean;
	askAgain(): void;
}

// A read in progress: when it began (as a count of invalidations), for what
// input, how to stop it, and what everyone waiting on it waits for
interface Reading<T> {
	invalidations: number;
	input: unknown;
	stop: AbortController;
	signalTaken: boolean;
	outcome: Promise<Outcome<T>>;
	settle: (outcome: Outcome<T>) => void;
}

function sameInput(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
	const fields = Object.entries(a);
	return (
		fields.length === Object.keys(b).length &&
		fields.every(([name, value]) => Object.is(value, (b as Record<string, unknown>)[name]))
	);
}

// The read, or a failure once `READ_TIMEOUT_MS` has passed without it, which
// `stop` is told of. A read stopped before then leaves no timer
function withDeadline<T>(read: Promise<T>, label: string, stop: AbortController): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			const reason = new Error(`Failed to ${label}: no answer in ${READ_TIMEOUT_MS / 1000} s`);
			reject(reason);
			stop.abort(reason);
		}, READ_TIMEOUT_MS);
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
	loading = $state.raw(false);
	/** How many times it has changed hands: a read settled, or it was emptied */
	settles = $state.raw(0);
	/** The count of invalidations when the read of `value` began: lower than the count now, a transaction has landed since */
	asOf = 0;

	readonly key: QueryKey;
	readonly #hash: string;
	#reading: Reading<T> | null = null;
	// Failures in a row: the first is logged, and each waits longer for its retry
	#failures = 0;
	readonly #holders = new Set<Holder>();
	#stopRetry: (() => void) | undefined;

	constructor(key: QueryKey, hash: string) {
		this.key = key;
		this.#hash = hash;
	}

	/** A retry is set for the failure that stands: it will be read on its own */
	get retrying(): boolean {
		return this.#stopRetry !== undefined;
	}

	/**
	 * Read now, or join the read in progress, by the rules above. Resolves
	 * with how the read that answers it ended, one that replaced the read it
	 * joined included. Never rejects.
	 */
	ask(ask: Ask<T>): Promise<Outcome<T>> {
		const running = this.#reading;
		if (!running) return this.#start(ask).outcome;
		const sameQuestion = sameInput(running.input, ask.input);
		if (sameQuestion && running.invalidations === invalidationCount()) return running.outcome;
		const next = this.#start(ask);
		running.stop.abort(new Error(`Failed to ${ask.label}: replaced by a newer read`));
		// Those who asked the same question wait for its replacement; those who
		// asked another were answered by nothing
		if (sameQuestion) void next.outcome.then(running.settle);
		else running.settle({ status: 'superseded' });
		return next.outcome;
	}

	/** Shown by `holder` from now on */
	hold(holder: Holder) {
		this.#holders.add(holder);
	}

	/**
	 * No longer shown by `holder`. Once nothing shows it, a read in progress
	 * that took its signal is stopped, which is no failure, and with
	 * `forgetUnshown` the entry goes: the next to ask for its key starts anew.
	 */
	leave(holder: Holder, forgetUnshown: boolean) {
		this.#holders.delete(holder);
		if (!this.#wantsRetry()) this.#dropRetry();
		if (this.#holders.size > 0) return;
		if (forgetUnshown) {
			this.reset();
			if (entries.get(this.#hash) === this) entries.delete(this.#hash);
		} else if (this.#reading?.signalTaken) {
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
		this.failure = null;
		this.settles++;
	}

	#start(ask: Ask<T>): Reading<T> {
		let settle!: (outcome: Outcome<T>) => void;
		const outcome = new Promise<Outcome<T>>((resolve) => (settle = resolve));
		const reading: Reading<T> = {
			invalidations: invalidationCount(),
			input: ask.input,
			stop: new AbortController(),
			signalTaken: false,
			outcome,
			settle
		};
		this.#reading = reading;
		this.loading = true;
		const context: ReadContext = {
			get signal() {
				reading.signalTaken = true;
				return reading.stop.signal;
			}
		};
		const previous = this.value ?? null;
		// The read begins here, in the ask. One that throws as it starts
		// (parseEther on partial input) has failed like any other
		const read = (async () => ask.read(previous, context))();
		// What a read brings once it is no longer the key's is dropped: it was
		// replaced, forgotten, or stopped
		withDeadline(read, ask.label, reading.stop).then(
			(value) => {
				if (this.#reading === reading) this.#land(reading, value, ask);
			},
			(error: unknown) => {
				if (this.#reading === reading) this.#fail(reading, error, ask);
			}
		);
		return reading;
	}

	#land(reading: Reading<T>, value: T, ask: Ask<T>) {
		this.#reading = null;
		this.#failures = 0;
		this.#dropRetry();
		const held = ask.share ? shareEqual(this.value, value) : value;
		this.value = held;
		this.asOf = reading.invalidations;
		this.updatedAt = Date.now();
		this.failure = null;
		this.loading = false;
		this.settles++;
		reading.settle({ status: 'landed', value: held });
	}

	#fail(reading: Reading<T>, thrown: unknown, ask: Ask<T>) {
		this.#reading = null;
		if (this.#failures === 0) console.error(`Failed to ${ask.label}:`, thrown);
		this.#failures++;
		const error = thrown instanceof Error ? thrown : new Error(`Failed to ${ask.label}`);
		this.failure = error;
		this.loading = false;
		this.settles++;
		this.#dropRetry();
		if (this.#wantsRetry()) this.#retryLater();
		reading.settle({ status: 'failed', error });
	}

	// The read in progress is the key's no more: it is told to stop, what it
	// brings is dropped, and whoever waits on it is let go
	#stopReading(why: string) {
		const reading = this.#reading;
		if (!reading) return;
		this.#reading = null;
		this.loading = false;
		reading.stop.abort(new Error(`Read stopped: ${why}`));
		reading.settle({ status: 'dropped' });
	}

	#wantsRetry(): boolean {
		for (const holder of this.#holders) if (holder.retry) return true;
		return false;
	}

	// poll waits for a hidden tab to show; its first tick is the retry
	#retryLater() {
		this.#stopRetry = poll(() => {
			this.#dropRetry();
			for (const holder of this.#holders) {
				if (holder.retry) return holder.askAgain();
			}
		}, retryDelay(this.#failures));
	}

	#dropRetry() {
		this.#stopRetry?.();
		this.#stopRetry = undefined;
	}
}

// Every key that has been asked for, by its hash. An entry stays for the life
// of the page unless whoever showed it last said to forget it unshown
const entries = new Map<string, Entry<unknown>>();

/** The entry of `key`, made when it is first asked for */
export function entryFor<T>(key: QueryKey): Entry<T> {
	const hash = hashKey(key);
	let entry = entries.get(hash);
	if (!entry) {
		entry = new Entry<unknown>(key, hash);
		entries.set(hash, entry);
	}
	return entry as Entry<T>;
}

/** Every entry there is, for whoever empties those of its own (a Web3Query's arguments) */
export function allEntries(): Entry<unknown>[] {
	return [...entries.values()];
}
