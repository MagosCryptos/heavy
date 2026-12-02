// Which block the calls of a chain are made at (position.ts), said once, as
// plain data and one function: what the layer knows of a chain's blocks,
// what can happen, and what each event makes of it (`step`). It reads
// nothing and keeps no time of its own. `positionTable.test.ts` walks the
// real position.ts through every standing this reaches and every event, and
// fails where the two disagree, so this is the statement of the pin's
// behaviour that is enforced; `positionTable.md` is the same, printed, for a
// smaller world.

/** A block of the world walked: its number, and which of the two blocks of that number it is */
export type BlockName = `${1 | 2 | 3}${'a' | 'b'}`;

export const numberOf = (block: BlockName): number => Number(block[0]);

/** The world: every block of the numbers up to `numbers` */
export function blocksOf(numbers: 1 | 2 | 3): BlockName[] {
	const all: BlockName[] = ['1a', '1b', '2a', '2b', '3a', '3b'];
	return all.slice(0, numbers * 2);
}

/** A pin: the block the calls made since the chain last moved are made at */
export interface ModelPin {
	/** Which pin it is: a call handed the same one makes the same call */
	id: number;
	/** The block, once it is known: at once for one pushed or mined, when the head is answered for one asked */
	known: BlockName | null;
	/** Its head could not be asked */
	failed: boolean;
	/** When it was learnt (asked for, pushed, mined, or pushed again) */
	at: number;
	/** The turn it was asked for or learnt in (answered, pushed or mined); a pushed one is kept whatever its turn */
	turn: number;
	/** The head was pushed: nothing asks for it again while it is the latest pushed */
	pushed: boolean;
	/** The order in which a call was first handed it, from 1; null while none was */
	handed: number | null;
}

export interface Model {
	now: number;
	/** The turn it is (turn.ts): what is done in one go, which ends with the microtasks queued in it */
	turn: number;
	/** The pin held: the one the next call is handed while it is the head as far as is known */
	pin: ModelPin | null;
	/** The highest block ever read at, unless the chain was reorganised below it */
	floor: BlockName | null;
	/** The block learnt at each number */
	learnt: Partial<Record<number, BlockName>>;
	/** The pins whose head is asked and not answered yet, oldest first: the held one, and those something took the place of */
	asking: ModelPin[];
	/** Every pin a call was handed, in order */
	handed: ModelPin[];
	/** How many pins were made, and how many times the head was asked for */
	pins: number;
	asks: number;
	/** What the latest event answered with: the pin a call was handed */
	answered: { call: number } | null;
}

export type Event =
	| 'call'
	| 'chain asked anew'
	| 'a turn ends'
	| 'half a block'
	| `head answers ${'1st' | '2nd'}: ${BlockName}`
	| `head fails ${'1st' | '2nd'}`
	| `pushed ${BlockName}`
	| `mined ${BlockName}`
	| `left ${BlockName}`;

/** Every event of a world of `numbers` numbers */
export function eventsOf(numbers: 1 | 2 | 3): Event[] {
	const blocks = blocksOf(numbers);
	return [
		'call',
		'chain asked anew',
		'a turn ends',
		'half a block',
		...blocks.map((block): Event => `head answers 1st: ${block}`),
		...blocks.map((block): Event => `head answers 2nd: ${block}`),
		'head fails 1st',
		'head fails 2nd',
		...blocks.map((block): Event => `pushed ${block}`),
		...blocks.map((block): Event => `mined ${block}`),
		...blocks.map((block): Event => `left ${block}`)
	];
}

// No more heads than this are asked at a time: a third call would only wait
// behind two that nothing has answered
const ASKS_AT_A_TIME = 2;

/**
 * Whether `event` comes in a turn of its own: a call and the chain asked
 * anew are what the app does in one go, and the rest arrive on their own (an
 * answer, a pushed head, a receipt, time passing), each in a new turn, which
 * goes on until another event begins the next. So a transaction's block is
 * learnt in the turn its reads are asked anew in
 */
export function beginsTurn(event: Event): boolean {
	return event !== 'call' && event !== 'chain asked anew';
}

export function initial(): Model {
	return {
		now: 0,
		turn: 0,
		pin: null,
		floor: null,
		learnt: {},
		asking: [],
		handed: [],
		pins: 0,
		asks: 0,
		answered: null
	};
}

/** Where a block just learnt stands to the floor */
type Placed = 'ahead' | 'the floor' | 'behind' | 'replaced';

export class PositionModel {
	constructor(
		/** The block time, in ms */
		readonly blockTime: number
	) {}

	/** Whether the pin held is still the head as far as is known: learnt within the block time */
	#current(m: Model): boolean {
		return m.pin !== null && m.now - m.pin.at < this.blockTime;
	}

	enabled(m: Model, event: Event): boolean {
		if (event === 'call') return this.#current(m) || m.asking.length < ASKS_AT_A_TIME;
		if (event.startsWith('head answers 1st') || event === 'head fails 1st')
			return m.asking.length >= 1;
		if (event.startsWith('head answers 2nd') || event === 'head fails 2nd')
			return m.asking.length >= 2;
		return true;
	}

	// A block was learnt. Another block at a number already learnt, at the
	// floor or below it, is the chain reorganised; one below the floor that
	// says nothing new is a node that lags
	#place(m: Model, block: BlockName): Placed {
		const before = m.learnt[numberOf(block)];
		m.learnt = { ...m.learnt, [numberOf(block)]: block };
		if (m.floor === null || numberOf(block) > numberOf(m.floor)) return 'ahead';
		if (block === m.floor) return 'the floor';
		if (numberOf(block) === numberOf(m.floor)) return 'replaced';
		return before !== undefined && before !== block ? 'replaced' : 'behind';
	}

	#pin(m: Model, known: BlockName | null, pushed: boolean): ModelPin {
		const pin = {
			id: ++m.pins,
			known,
			failed: false,
			at: m.now,
			turn: m.turn,
			pushed,
			handed: null
		};
		m.pin = pin;
		return pin;
	}

	step(from: Model, event: Event): Model {
		// A pin is replaced, never changed in place, so a standing before is as it was
		const m: Model = {
			...from,
			asking: [...from.asking],
			handed: [...from.handed],
			answered: null
		};
		const change = (pin: ModelPin, to: Partial<ModelPin>): ModelPin => {
			const changed = { ...pin, ...to };
			if (m.pin === pin) m.pin = changed;
			m.asking = m.asking.map((each) => (each === pin ? changed : each));
			m.handed = m.handed.map((each) => (each === pin ? changed : each));
			return changed;
		};
		if (beginsTurn(event)) m.turn++;
		if (event === 'a turn ends') return m;

		if (event === 'call') {
			let pin = m.pin;
			if (!this.#current(m) || pin === null) {
				pin = this.#pin(m, null, false);
				m.asking.push(pin);
				m.asks++;
			}
			if (pin.handed === null) {
				pin = change(pin, { handed: m.handed.length + 1 });
				m.handed.push(pin);
			}
			m.answered = { call: pin.handed! };
			return m;
		}

		if (event === 'chain asked anew') {
			// A pushed head is the head for as long as nothing newer is, and one
			// asked for or learnt in this turn is the head as it is now
			if (m.pin && !m.pin.pushed && m.pin.turn !== m.turn) m.pin = null;
			return m;
		}

		if (event === 'half a block') {
			m.now += this.blockTime / 2;
			return m;
		}

		const [, which, failed] = /^head (?:answers|fails) (1st|2nd)(?:: (.+))?$/.exec(event) ?? [];
		if (which) {
			const asked = m.asking[which === '1st' ? 0 : 1]!;
			m.asking = m.asking.filter((each) => each !== asked);
			if (failed === undefined) {
				// The next call asks again
				if (m.pin === asked) m.pin = null;
				change(asked, { failed: true });
				return m;
			}
			const head = failed as BlockName;
			const placed = this.#place(m, head);
			if (placed === 'ahead' || placed === 'replaced') {
				m.floor = head;
				// Asked before whatever took its place was learnt: it is no pin for
				// the calls made now, and a pin known at another block is none either
				if (m.pin !== asked && m.pin?.known) m.pin = null;
			}
			// A head reported lower, by a node that lags, leaves it at the floor
			change(asked, { known: m.floor, turn: m.turn });
			return m;
		}

		const block = event.slice(-2) as BlockName;

		if (event.startsWith('pushed')) {
			const placed = this.#place(m, block);
			// A head before a block already read at is no head to read at
			if (placed === 'behind') return m;
			if (placed === 'the floor' && m.pin?.known === block) {
				change(m.pin, { at: m.now, pushed: true });
			} else {
				m.floor = block;
				this.#pin(m, block, true);
			}
			return m;
		}

		if (event.startsWith('mined')) {
			const placed = this.#place(m, block);
			if (placed === 'ahead' || placed === 'replaced') {
				m.floor = block;
				this.#pin(m, block, false);
			}
			return m;
		}

		// left: a node said the block is no longer part of the chain
		if (m.pin?.known === block) m.pin = null;
		if (m.floor === block) m.floor = null;
		return m;
	}

	/** What whoever uses the position finds: the pins the calls were handed, the heads asked for, and the latest answer */
	seen(m: Model): string {
		const pins = m.handed.map(
			(pin) => `#${pin.handed} ${pin.failed ? 'failed' : (pin.known ?? 'asked')}`
		);
		const answered = m.answered === null ? '' : `, the call was handed #${m.answered.call}`;
		return `${m.asks} head${m.asks === 1 ? '' : 's'} asked for, pins [${pins.join(', ')}], floor ${m.floor ?? 'none'}${answered}`;
	}

	/** How old the pin held is, in half blocks, as far as it tells two standings apart */
	age(m: Model): number {
		return m.pin ? Math.min(2, (m.now - m.pin.at) / (this.blockTime / 2)) : 0;
	}

	/** The standing of `m`, without the times and counts that tell no two standings apart */
	signature(m: Model): string {
		// Whether a call was handed a pin yet tells its number in what is seen, and no standing from another
		const pin = (each: ModelPin) =>
			`${each.known ?? 'asked'}${each.pushed ? ' pushed' : ''}${each.turn === m.turn ? ' this turn' : ''}`;
		return [
			`floor ${m.floor ?? 'none'}`,
			`learnt ${[1, 2, 3].map((number) => m.learnt[number] ?? '--').join(' ')}`,
			m.pin ? `pin ${pin(m.pin)}, ${this.age(m)} half blocks old` : 'no pin',
			`asking ${m.asking.map((each) => (each === m.pin ? 'held' : 'replaced')).join(', ') || 'nothing'}`
		].join(' | ');
	}

	/**
	 * What must be true of every event at every standing, whatever the table
	 * says: returns the sentences `event` broke on its way from `before` to
	 * `after`, none when it kept them all.
	 */
	broken(before: Model, event: Event, after: Model): string[] {
		const broken: string[] = [];
		const learns = /^(?:head answers (?:1st|2nd): |pushed |mined )(.+)$/.exec(event)?.[1] as
			BlockName | undefined;

		if (after.pin?.known && after.pin.known !== after.floor)
			broken.push('a pin that is known is known at the floor');

		if (before.floor !== null && after.floor !== before.floor) {
			const lower = after.floor === null || numberOf(after.floor) <= numberOf(before.floor);
			if (after.floor === null) {
				if (event !== `left ${before.floor}`)
					broken.push('the floor is taken away only when its block left the chain');
			} else if (lower) {
				const known = before.learnt[numberOf(after.floor)];
				if (learns !== after.floor || known === undefined || known === after.floor)
					broken.push(
						'the floor moves to a block that is not higher only when another block was learnt at a number already learnt'
					);
			}
		}

		for (const [index, pin] of after.handed.entries()) {
			const was = before.handed[index];
			if (
				pin.known !== null &&
				(was === undefined || was.known === null) &&
				pin.known !== after.floor
			)
				broken.push('a pin comes to be known at the floor of that moment');
			if (was?.known && pin.known !== was.known)
				broken.push('a pin that is known stays at its block');
		}

		if (event === 'call') {
			const again = this.step(after, 'call');
			if (
				again.asks !== after.asks ||
				!('call' in again.answered!) ||
				!('call' in after.answered!) ||
				again.answered.call !== after.answered.call
			)
				broken.push('two calls with nothing between them are made at one pin, and ask once');
		}

		// A head pushed that was taken as the head (one behind the floor is not)
		if (event.startsWith('pushed') && after.pin?.pushed && after.pin.at === after.now) {
			const asked = this.step(this.step(after, 'chain asked anew'), 'call');
			if (asked.asks !== after.asks)
				broken.push('nothing asks for the head while the one pushed is the head');
		}

		if (event.startsWith('mined')) {
			if (after.floor === null || numberOf(after.floor) < numberOf(learns!))
				broken.push('nothing is read below the block a transaction was mined in');
		}

		if (
			event === 'chain asked anew' &&
			after.pin &&
			!after.pin.pushed &&
			after.pin.turn !== after.turn
		)
			broken.push('a head asked for in a turn before the chain was asked anew is no pin after it');

		// What is asked in one go is asked of one block: a Retry over three
		// values once read them at three
		if (event === 'chain asked anew' && this.enabled(after, 'call')) {
			const first = this.step(after, 'call');
			const again = this.step(first, 'chain asked anew');
			const second = this.enabled(again, 'call') ? this.step(again, 'call') : null;
			if (
				second === null ||
				second.asks !== first.asks ||
				second.answered?.call !== first.answered?.call
			)
				broken.push(
					'the chain asked anew again in one turn asks for no head, and the calls of the turn are made at one pin'
				);
		}

		if (event.startsWith('head answers')) {
			const asked = before.asking[event.includes('1st') ? 0 : 1]!;
			if (after.pin?.known && after.pin.id !== asked.id && after.pin.id !== before.pin?.id)
				broken.push('the answer to a head asked for makes no pin of its own');
			if (before.pin?.id !== asked.id && after.pin?.id === asked.id)
				broken.push('a pin something took the place of is not held again');
		}

		return broken;
	}
}

/** One standing the model reaches: the shortest way to it, and what each event makes of it */
export interface Reached {
	path: Event[];
	model: Model;
	signature: string;
	next: Map<Event, string>;
}

/** Every standing `events` reach from the start, breadth first, up to `limit` (which a test checks was not hit) */
export function explore(
	position: PositionModel,
	events: readonly Event[],
	limit: number
): Map<string, Reached> {
	const start = initial();
	const reached = new Map<string, Reached>();
	const first: Reached = {
		path: [],
		model: start,
		signature: position.signature(start),
		next: new Map()
	};
	reached.set(first.signature, first);
	const queue = [first];
	for (let at = queue.shift(); at; at = queue.shift()) {
		for (const event of events) {
			if (!position.enabled(at.model, event)) continue;
			const model = position.step(at.model, event);
			const signature = position.signature(model);
			at.next.set(event, signature);
			if (reached.has(signature) || reached.size >= limit) continue;
			const found: Reached = { path: [...at.path, event], model, signature, next: new Map() };
			reached.set(signature, found);
			queue.push(found);
		}
	}
	return reached;
}
