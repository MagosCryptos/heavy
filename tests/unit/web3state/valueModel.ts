// What a Web3Value does, said once, as plain data and one function: where a
// value stands (its characteristics), what can happen to it (the events), and
// what each event makes of each standing (`step`). It reads nothing and keeps
// no time of its own. `valueTable.svelte.test.ts` walks the real Web3Value
// through every standing this reaches and every event, and fails where the
// two disagree, so this is the statement of the value's behaviour that is
// enforced; `valueTable.md` is the same, printed.

/** The arguments a value is asked for: two that differ, or none (`of` returns null) */
export type Args = 'A' | 'B' | null;

/** The options of the value walked, as the model needs them */
export interface ModelOptions {
	/** `every`, in blocks: 1 when left out, `Infinity` for no period (a failure is then read again on the retry's schedule) */
	every?: number;
	/** `freshFor`, in blocks: the period when left out, and 0 with none */
	freshFor?: number;
	/** `invalidatedBy: [the tag]`: only a transaction that names it, or names none, reads it again */
	tagged?: boolean;
	dropOnFailure?: boolean;
	forgetUnshown?: boolean;
	/** `droppedBy: the tag` */
	droppedBy?: boolean;
	debounce?: boolean;
	keepWhileLoading?: boolean;
}

/** The timings the value was told, in ms */
export interface ModelTimings {
	block: number;
	debounce: number;
	retryDelay: (failures: number) => number;
}

// What is kept for one set of arguments
interface Kept {
	/** The read that brought the value held (its number), when, and at what count of changes it began */
	held: { read: number; at: number; began: number } | null;
	/** The latest read that settled failed */
	failed: boolean;
	/** Failures in a row */
	failures: number;
	/** The read in progress, and the count of changes it began at */
	reading: { read: number; began: number } | null;
	/** When its failure is read again, with no period to do it */
	retryAt: number | null;
	/** How many times it changed hands: a read settled, or it was emptied */
	settles: number;
}

// keepWhileLoading: what the arguments before showed, for the ones named now
// to show until what is kept for them changes hands
type Carry = { read: number; settles: number } | null;

export interface Model {
	now: number;
	/** Invalidations and drops so far */
	changes: number;
	/** The count at the latest transaction that changes the value, and at the latest drop of its terms */
	lastTransaction: number;
	lastDrop: number;
	shown: boolean;
	/** When it came to be shown: its period counts from then */
	shownAt: number;
	args: Args;
	/** debounce: the arguments whose read was asked for since they were turned to, and those a read waits for typing to stop for */
	asked: 'A' | 'B' | 'none yet' | 'not shown';
	waitsFor: 'A' | 'B' | null;
	/** keepWhileLoading: what the arguments named now carry over, and whose it was worked out for */
	carry: Carry;
	before: { args: 'A' | 'B'; carry: Carry } | null;
	kept: { A: Kept; B: Kept };
	/** Reads begun so far: the next one's number is one more */
	reads: number;
}

export type Event =
	| 'show'
	| 'leave'
	| 'args A'
	| 'args B'
	| 'no args'
	| 'block'
	| 'typing stops'
	| 'transaction'
	| 'other transaction'
	| 'drop'
	| 'lands A'
	| 'lands B'
	| 'fails A'
	| 'fails B'
	| 'refresh()'
	| 'freshValue()'
	| 'loadedValue()';

/** What whoever looks at the value finds, and how many reads have begun */
export interface Seen {
	/** The number of the read that brought `current`, or null */
	current: number | null;
	/** Nothing to show yet, neither a value nor a failure, with a read on its way */
	loading: boolean;
	/** A read is on its way, whatever is held */
	reading: boolean;
	error: boolean;
	updatedAt: boolean;
	/** Whether it says the chain it was read on: it does of what it holds */
	chainId: boolean;
	reads: number;
}

const nothingKept = (): Kept => ({
	held: null,
	failed: false,
	failures: 0,
	reading: null,
	retryAt: null,
	settles: 0
});

export function initial(): Model {
	return {
		now: 0,
		changes: 0,
		lastTransaction: 0,
		lastDrop: 0,
		shown: false,
		shownAt: 0,
		args: 'A',
		asked: 'not shown',
		waitsFor: null,
		carry: null,
		before: { args: 'A', carry: null },
		kept: { A: nothingKept(), B: nothingKept() },
		reads: 0
	};
}

export class ValueModel {
	constructor(
		readonly options: ModelOptions,
		readonly timings: ModelTimings
	) {}

	// What was read before this count is no longer the value
	#since(m: Model): number {
		return this.options.droppedBy ? Math.max(m.lastTransaction, m.lastDrop) : m.lastTransaction;
	}

	/** The period in ms, or null with none */
	get period(): number | null {
		const { every = 1 } = this.options;
		return every === Infinity ? null : every * this.timings.block;
	}

	#freshFor(): number {
		const { freshFor } = this.options;
		return freshFor === undefined ? (this.period ?? 0) : freshFor * this.timings.block;
	}

	/** Held, young enough, read after the latest transaction and drop that concern it, and no failure since */
	fresh(m: Model, kept: Kept): boolean {
		return (
			!kept.failed &&
			kept.held !== null &&
			m.now - kept.held.at < this.#freshFor() &&
			kept.held.began >= this.#since(m)
		);
	}

	/** Its terms were dropped after it was read */
	droppedTerms(m: Model, kept: Kept): boolean {
		return !!this.options.droppedBy && kept.held !== null && kept.held.began < m.lastDrop;
	}

	/** Held, and shown as nothing */
	hidden(m: Model, kept: Kept): boolean {
		return (!!this.options.dropOnFailure && kept.failed) || this.droppedTerms(m, kept);
	}

	#empty(kept: Kept) {
		Object.assign(kept, nothingKept(), { settles: kept.settles + 1 });
	}

	/** A read of the arguments named now waits for typing to stop */
	waiting(m: Model): boolean {
		return !!this.options.debounce && m.shown && m.args !== null && m.asked !== m.args;
	}

	// An ask that a read waiting for typing to stop answers: a period's tick,
	// a transaction, a refresh
	#askUnlessWaiting(m: Model) {
		if (!this.waiting(m)) this.#ask(m);
	}

	// What is kept for `args` shows, with what was carried over to it
	#shownBy(kept: Kept, carry: Carry): number | null {
		if (kept.held) return kept.held.read;
		return carry && carry.settles === kept.settles && !kept.failed ? carry.read : null;
	}

	// keepWhileLoading: the arguments turned to carry over what the ones
	// before showed, unless that is hidden
	#carryOver(m: Model) {
		if (!this.options.keepWhileLoading) return;
		const before = m.before && m.kept[m.before.args];
		const held =
			m.before && before && !this.hidden(m, before) ? this.#shownBy(before, m.before.carry) : null;
		m.carry =
			m.args !== null && held !== null ? { read: held, settles: m.kept[m.args].settles } : null;
		m.before = m.args === null ? null : { args: m.args, carry: m.carry };
	}

	#begin(m: Model, kept: Kept) {
		kept.reading = { read: ++m.reads, began: m.changes };
	}

	// An ask of the arguments named now. Each event is a turn of its own, so
	// `anew` (freshValue) joins nothing
	#ask(m: Model, anew = false) {
		if (m.args === null) return;
		const kept = m.kept[m.args];
		if (this.droppedTerms(m, kept)) this.#empty(kept);
		if (!kept.reading || anew || kept.reading.began < this.#since(m)) this.#begin(m, kept);
	}

	// Shown, the arguments named now are held: read unless what is held is
	// fresh, and with debounce once typing has stopped
	#follow(m: Model) {
		m.waitsFor = null;
		if (m.args === null) return;
		const fresh = this.fresh(m, m.kept[m.args]);
		if (!this.options.debounce) {
			if (!fresh) this.#ask(m);
		} else if (fresh) {
			m.asked = m.args;
		} else {
			m.asked = 'none yet';
			m.waitsFor = m.args;
		}
	}

	// Typing has stopped: the read that waited begins
	#typingStopped(m: Model) {
		if (m.waitsFor === null) return;
		m.asked = m.waitsFor;
		m.waitsFor = null;
		this.#ask(m);
	}

	// Nothing shows these arguments any more
	#left(m: Model, args: Args) {
		if (args === null) return;
		const kept = m.kept[args];
		kept.retryAt = null;
		if (this.options.forgetUnshown) this.#empty(kept);
	}

	/** Whether `event` can happen to `m` at all */
	enabled(m: Model, event: Event): boolean {
		switch (event) {
			case 'show':
				return !m.shown;
			case 'leave':
				return m.shown;
			case 'args A':
				return m.args !== 'A';
			case 'args B':
				return m.args !== 'B';
			case 'no args':
				return m.args !== null;
			case 'lands A':
			case 'fails A':
				return m.kept.A.reading !== null;
			case 'lands B':
			case 'fails B':
				return m.kept.B.reading !== null;
			case 'typing stops':
				return m.waitsFor !== null;
			case 'other transaction':
				return !!this.options.tagged;
			case 'drop':
				return !!this.options.droppedBy;
			default:
				return true;
		}
	}

	/** What `event` makes of `before` */
	step(before: Model, event: Event): Model {
		const m = structuredClone(before);
		switch (event) {
			case 'show':
				m.shown = true;
				m.shownAt = m.now;
				m.asked = 'none yet';
				this.#follow(m);
				break;
			case 'leave':
				this.#left(m, m.args);
				m.shown = false;
				m.asked = 'not shown';
				m.waitsFor = null;
				break;
			case 'args A':
			case 'args B':
			case 'no args': {
				const from = m.args;
				m.args = event === 'args A' ? 'A' : event === 'args B' ? 'B' : null;
				// Before the ones left are forgotten
				this.#carryOver(m);
				if (m.shown) {
					this.#left(m, from);
					this.#follow(m);
				}
				break;
			}
			case 'block': {
				const from = m.now;
				m.now += this.timings.block;
				// What waited for typing to stop no longer does
				this.#typingStopped(m);
				if (!m.shown || m.args === null) break;
				// With no period, a failure is read again once its wait is over;
				// with one, each period that ends reads
				const kept = m.kept[m.args];
				const period = this.period;
				if (period === null) {
					if (kept.retryAt !== null && kept.retryAt <= m.now) {
						kept.retryAt = null;
						this.#ask(m);
					}
				} else if (
					Math.floor((m.now - m.shownAt) / period) > Math.floor((from - m.shownAt) / period)
				) {
					this.#askUnlessWaiting(m);
				}
				break;
			}
			case 'typing stops':
				m.now += this.timings.debounce;
				this.#typingStopped(m);
				break;
			case 'transaction':
				m.lastTransaction = ++m.changes;
				if (m.shown) this.#askUnlessWaiting(m);
				break;
			case 'other transaction':
				m.changes++;
				break;
			case 'drop':
				m.lastDrop = ++m.changes;
				if (m.shown && m.args !== null) {
					this.#empty(m.kept[m.args]);
					this.#askUnlessWaiting(m);
				}
				break;
			case 'lands A':
			case 'lands B': {
				const kept = m.kept[event === 'lands A' ? 'A' : 'B'];
				const reading = kept.reading!;
				Object.assign(kept, nothingKept(), {
					held: { read: reading.read, at: m.now, began: reading.began },
					settles: kept.settles + 1
				});
				break;
			}
			case 'fails A':
			case 'fails B': {
				const args = event === 'fails A' ? 'A' : 'B';
				const kept = m.kept[args];
				kept.reading = null;
				kept.failed = true;
				kept.failures++;
				kept.settles++;
				const held = m.shown && m.args === args;
				kept.retryAt =
					held && this.period === null ? m.now + this.timings.retryDelay(kept.failures) : null;
				break;
			}
			case 'refresh()':
				this.#askUnlessWaiting(m);
				break;
			case 'freshValue()':
				this.#ask(m, true);
				break;
			case 'loadedValue()': {
				const kept = m.args === null ? null : m.kept[m.args];
				if (kept && !(kept.held && !this.hidden(m, kept))) this.#ask(m);
				break;
			}
		}
		return m;
	}

	/** What whoever looks at the value finds */
	seen(m: Model): Seen {
		const kept = m.args === null ? null : m.kept[m.args];
		const held = kept?.held && !this.hidden(m, kept) ? kept.held : null;
		const current = kept && !this.hidden(m, kept) ? this.#shownBy(kept, m.carry) : null;
		const reading = !!kept?.reading || this.waiting(m);
		return {
			current,
			loading: reading && current === null && !kept?.failed,
			reading,
			error: !!kept?.failed,
			updatedAt: held !== null,
			chainId: held !== null,
			reads: m.reads
		};
	}

	// One characteristic each, in the words of the table

	/** What is held for `args`, and how it stands */
	standing(m: Model, args: 'A' | 'B'): string {
		const kept = m.kept[args];
		if (!kept.held) return 'nothing';
		if (this.droppedTerms(m, kept)) return 'dropped';
		if (kept.held.began < m.lastTransaction) return 'outdated';
		const left = kept.held.at + this.#freshFor() - m.now;
		if (left <= 0) return 'old';
		// How long it stays good tells two standings apart when it is not for good
		const blocks = Math.ceil(left / this.timings.block);
		return left === Infinity || this.#freshFor() <= this.timings.block
			? 'good'
			: `good for ${blocks} more block${blocks === 1 ? '' : 's'}`;
	}

	/** Where its period stands, in blocks since the last one ended; null with none, with one of a block, and while not shown */
	phase(m: Model): number | null {
		const period = this.period;
		if (!m.shown || period === null || period <= this.timings.block) return null;
		return Math.floor(((m.now - m.shownAt) % period) / this.timings.block);
	}

	/** The read of `args`: none, one that answers an ask, or one from before a transaction or a drop */
	reading(m: Model, args: 'A' | 'B'): string {
		const { reading } = m.kept[args];
		if (!reading) return 'none';
		return reading.began >= this.#since(m) ? 'running' : 'from before';
	}

	/** How long until the failure of `args` is read again, in blocks (rounded up); null with no retry waiting */
	retryIn(m: Model, args: 'A' | 'B'): number | null {
		const { retryAt } = m.kept[args];
		return retryAt === null ? null : Math.max(0, Math.ceil((retryAt - m.now) / this.timings.block));
	}

	/** The standing of `m`, without the times and counts that tell no two standings apart */
	signature(m: Model): string {
		const of = (args: 'A' | 'B') => {
			const kept = m.kept[args];
			return [
				this.standing(m, args),
				// How many in a row tells standings apart only where it sets the wait
				kept.failed ? `failed ${this.period === null ? Math.min(kept.failures, 4) : ''}` : 'ok',
				this.reading(m, args),
				this.retryIn(m, args) ?? '-'
			].join(',');
		};
		const carried = (carry: Carry, args: Args) =>
			carry && args !== null && carry.settles === m.kept[args].settles ? 'carried' : '-';
		return [
			m.shown ? 'shown' : 'unshown',
			m.args ?? 'none',
			of('A'),
			of('B'),
			this.phase(m) ?? '-',
			this.options.debounce ? `asked ${m.asked}, waits for ${m.waitsFor ?? 'none'}` : '-',
			this.options.keepWhileLoading
				? `${carried(m.carry, m.args)}, before ${m.before?.args ?? 'none'} ${carried(m.before?.carry ?? null, m.before?.args ?? null)}`
				: '-'
		].join(' | ');
	}
}

/** One standing the model reaches: the shortest way to it, and what each event makes of it */
export interface Reached {
	path: Event[];
	model: Model;
	signature: string;
	next: Map<Event, string>;
}

/**
 * Every standing `events` reach from the start, breadth first, up to `limit`
 * (which a test checks was not hit). With `within`, only those that many
 * events away or nearer are handed the events.
 */
export function explore(
	value: ValueModel,
	events: readonly Event[],
	limit: number,
	within = Infinity
): Map<string, Reached> {
	const start = initial();
	const reached = new Map<string, Reached>();
	const first: Reached = {
		path: [],
		model: start,
		signature: value.signature(start),
		next: new Map()
	};
	reached.set(first.signature, first);
	const queue = [first];
	for (let at = queue.shift(); at; at = queue.shift()) {
		if (at.path.length > within) continue;
		for (const event of events) {
			if (!value.enabled(at.model, event)) continue;
			const model = value.step(at.model, event);
			const signature = value.signature(model);
			at.next.set(event, signature);
			if (reached.has(signature) || reached.size >= limit) continue;
			const found: Reached = { path: [...at.path, event], model, signature, next: new Map() };
			reached.set(signature, found);
			queue.push(found);
		}
	}
	return reached;
}
