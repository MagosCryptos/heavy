// When the block clock beats (blockClock.ts), said once, as plain data and
// one function: what the chain does, what the socket pushes, what the timer
// finds when it asks for the head, whether the tab is shown, and the beats
// that follow (`step`). `clockTable.test.ts` walks the real clock and the
// real position.ts through every sequence of events, and fails where the two
// disagree; `clockTable.md` is the same, printed, for the shorter sequences.
//
// The rule it states: one beat for each block learnt, whoever learnt it, and
// never a second for a block; a beat for no block only where the head could
// not be asked, so what failed is tried again.

export type Event =
	| 'pushed the next block'
	| 'pushed again'
	| 'pushed the block before'
	| 'pushed a reorganised head'
	| 'mined in the next block'
	| 'a block time: the head as it stands'
	| 'a block time: the chain moved on'
	| "a block time: the head can't be asked"
	| 'hidden'
	| 'shown';

export const EVENTS: readonly Event[] = [
	'pushed the next block',
	'pushed again',
	'pushed the block before',
	'pushed a reorganised head',
	'mined in the next block',
	'a block time: the head as it stands',
	'a block time: the chain moved on',
	"a block time: the head can't be asked",
	'hidden',
	'shown'
];

/** A block: its number, and which block of that number (0 the first, 1 and 2 the chain reorganised) */
export interface Block {
	number: number;
	branch: number;
}

export const nameOf = (block: Block | null): string =>
	block === null ? 'none' : `${block.number}${'abc'[block.branch]}`;
const same = (one: Block | null, other: Block | null) =>
	one !== null && other !== null && one.number === other.number && one.branch === other.branch;

/** A beat: the block it was for (null: none could be learnt), and the block its calls were made at (null: they failed) */
export interface Beat {
	for: Block | null;
	readAt: Block | null;
}

export interface Model {
	/** In half block times: an event comes at an odd one, the timer at an even one */
	now: number;
	/** The chain: the branch at each number, and its head */
	chain: Record<number, number>;
	head: Block;
	/** What the layer learnt: the newest block (the floor), the block learnt at each number, the pin */
	floor: Block | null;
	learnt: Record<number, number>;
	pin: { at: number; known: Block; pushed: boolean } | null;
	/** The latest head pushed, and when */
	pushed: Block | null;
	pushedAt: number;
	/** The block the last beat was for */
	beaten: Block | null;
	hidden: boolean;
	/** A timer's beat fell while the tab was hidden */
	missed: boolean;
	beats: Beat[];
	/** How many times the head was asked for, and how many in the latest event */
	asks: number;
	asksNow: number;
}

/** The standing every sequence starts from: block 1a, learnt by a read half a block before the timer's first beat */
export function initial(): Model {
	return {
		now: 1,
		chain: { 1: 0 },
		head: { number: 1, branch: 0 },
		floor: { number: 1, branch: 0 },
		learnt: { 1: 0 },
		pin: { at: 1, known: { number: 1, branch: 0 }, pushed: false },
		pushed: null,
		pushedAt: -Infinity,
		beaten: null,
		hidden: false,
		missed: false,
		beats: [],
		asks: 1,
		asksNow: 0
	};
}

// How a head asked for is answered
type Answer = 'the head' | 'a failure';

export function enabled(m: Model, event: Event): boolean {
	if (event === 'pushed again') return m.pushed !== null;
	if (event === 'pushed the block before') return m.head.number > 1;
	if (event === 'pushed a reorganised head') return m.head.branch < 2;
	if (event === 'hidden') return !m.hidden;
	if (event === 'shown') return m.hidden;
	return true;
}

// A block learnt (position.ts `learn`): later than the floor, or another
// block at a number learnt (the chain reorganised), it is the floor and the
// pin; the floor itself pushed again is the pin, learnt now; a node that lags
// moves nothing. `asked` is the pin whose head this is the answer to
function learn(m: Model, block: Block, from: 'pushed' | 'mined' | { asked: number }) {
	const before = m.learnt[block.number];
	const floor = m.floor;
	const replaced =
		floor !== null &&
		block.number <= floor.number &&
		(block.number === floor.number ? !same(block, floor) : before !== undefined) &&
		before !== block.branch;
	m.learnt[block.number] = block.branch;
	const placed =
		floor === null || block.number > floor.number
			? 'ahead'
			: replaced
				? 'replaced'
				: block.number === floor.number
					? 'floor'
					: 'behind';
	const moved = placed === 'ahead' || placed === 'replaced';
	if (moved) m.floor = block;
	if (typeof from === 'object') m.pin = { at: from.asked, known: m.floor!, pushed: false };
	else if (moved || (from === 'pushed' && placed === 'floor'))
		m.pin = { at: m.now, known: block, pushed: from === 'pushed' };
}

// The head is asked for: the pin from now on, at what it is answered with
function ask(m: Model, answer: Answer): Block | null {
	m.asks++;
	m.asksNow++;
	if (answer === 'a failure') {
		m.pin = null;
		return null;
	}
	learn(m, m.head, { asked: m.now });
	return m.pin!.known;
}

// A call of the beat: made at the pin while it was learnt within a block's
// time, else at a head asked for
function call(m: Model, answer: Answer): Block | null {
	if (m.pin && m.now - m.pin.at < 2) return m.pin.known;
	return ask(m, answer);
}

// The clock's one decision: a beat for the newest block learnt, unless the
// last beat was for it
function newBlock(m: Model, answer: Answer): boolean {
	if (m.floor === null || same(m.beaten, m.floor)) return false;
	const at = m.floor;
	m.beaten = at;
	m.beats.push({ for: at, readAt: call(m, answer) });
	return true;
}

// No block could be learnt: a beat all the same, whose calls ask for the head
function blindBeat(m: Model, answer: Answer) {
	if (m.pin && !m.pin.pushed) m.pin = null;
	m.beats.push({ for: null, readAt: call(m, answer) });
}

// The timer, or the beat it missed while the tab was hidden
function onTimer(m: Model, answer: Answer) {
	if (newBlock(m, answer)) return;
	// A head pushed within a block's time: the socket is the clock
	if (m.now - m.pushedAt < 2) return;
	m.pin = null;
	if (ask(m, answer) === null) blindBeat(m, answer);
	else newBlock(m, answer);
}

function push(m: Model, block: Block) {
	learn(m, block, 'pushed');
	m.pushed = block;
	m.pushedAt = m.now;
	if (!m.hidden) newBlock(m, 'the head');
}

function next(m: Model): Block {
	const block = { number: m.head.number + 1, branch: 0 };
	m.chain[block.number] = 0;
	m.head = block;
	return block;
}

/** What `event` makes of `before` */
export function step(before: Model, event: Event): Model {
	// What an event changes in place is copied, and nothing deeper: a walk takes
	// hundreds of thousands of steps
	const m: Model = {
		...before,
		chain: { ...before.chain },
		learnt: { ...before.learnt },
		beats: [...before.beats],
		asksNow: 0
	};
	switch (event) {
		case 'pushed the next block':
			push(m, next(m));
			break;
		case 'pushed again':
			push(m, m.pushed!);
			break;
		case 'pushed the block before': {
			const number = m.head.number - 1;
			push(m, { number, branch: m.chain[number]! });
			break;
		}
		case 'pushed a reorganised head':
			m.head = { number: m.head.number, branch: m.head.branch + 1 };
			m.chain[m.head.number] = m.head.branch;
			push(m, m.head);
			break;
		case 'mined in the next block':
			learn(m, next(m), 'mined');
			break;
		case 'hidden':
			m.hidden = true;
			break;
		case 'shown':
			m.hidden = false;
			if (m.missed) {
				m.missed = false;
				onTimer(m, 'the head');
			}
			break;
		default: {
			if (event === 'a block time: the chain moved on') next(m);
			m.now++;
			if (m.hidden) m.missed = true;
			else onTimer(m, event === "a block time: the head can't be asked" ? 'a failure' : 'the head');
			m.now++;
		}
	}
	return m;
}

/** Every sequence of `length` events that can follow one another from the start */
export function sequencesOf(length: number): Event[][] {
	let all: { events: Event[]; model: Model }[] = [{ events: [], model: initial() }];
	for (let at = 0; at < length; at++) {
		all = all.flatMap(({ events, model }) =>
			EVENTS.filter((event) => enabled(model, event)).map((event) => ({
				events: [...events, event],
				model: step(model, event)
			}))
		);
	}
	return all.map(({ events }) => events);
}

/**
 * What follows a sequence to show what it left: the tab shown, if it was
 * hidden, and a block's time with the head as it stands
 */
export function probed(events: readonly Event[]): Event[] {
	const after = events.reduce(step, initial());
	return [
		...events,
		...(after.hidden ? (['shown'] as const) : []),
		'a block time: the head as it stands'
	];
}

/** The beats in a line, and the heads asked for */
export function says(m: Pick<Model, 'beats' | 'asks'>): string {
	const beats = m.beats.map((beat) =>
		beat.for === null
			? `none for no block (its calls ${beat.readAt === null ? 'fail' : `at ${nameOf(beat.readAt)}`})`
			: `${nameOf(beat.for)}${same(beat.for, beat.readAt) ? '' : ` (its calls at ${nameOf(beat.readAt)})`}`
	);
	return `beats ${beats.join(', ') || 'none'}; ${m.asks} head${m.asks === 1 ? '' : 's'} asked for`;
}

/**
 * The rule's sentences of a walk: no block beaten twice, a beat's calls made
 * at its block or a later one, a beat for no block only where the head could
 * not be asked, at most one head asked for in an event where it was answered,
 * and nothing learnt left without a beat once the probe has run. Each
 * broken one is said.
 */
export function broken(
	beats: readonly Beat[],
	floor: Block | null,
	asksBy: readonly { event: Event; asks: number }[],
	blindBy: readonly Event[]
): string[] {
	const found: string[] = [];
	const beaten = beats.flatMap((beat) => (beat.for ? [nameOf(beat.for)] : []));
	if (new Set(beaten).size !== beaten.length)
		found.push(`a block beaten twice: ${beaten.join(', ')}`);
	for (const beat of beats) {
		if (beat.for && (beat.readAt === null || beat.readAt.number < beat.for.number))
			found.push(`the beat for ${nameOf(beat.for)} read at ${nameOf(beat.readAt)}`);
	}
	for (const event of blindBy) {
		if (event !== "a block time: the head can't be asked")
			found.push(`a beat for no block at "${event}"`);
	}
	for (const { event, asks } of asksBy) {
		if (event !== "a block time: the head can't be asked" && asks > 1)
			found.push(`${asks} heads asked for at "${event}"`);
	}
	const last = beats.findLast((beat) => beat.for !== null);
	if (!floor || !last || nameOf(last.for) !== nameOf(floor))
		found.push(`${nameOf(floor)} learnt and never beaten`);
	return found;
}
