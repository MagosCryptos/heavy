import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The turn is the walk's (turn.ts says when one ends in the app): an event
// that comes on its own begins one, as the model says
const turns = vi.hoisted(() => ({ now: 0 }));
vi.mock('#lib/web3state/turn.js', () => ({
	thisTurn: () => turns.now,
	inThisTurn: (made: number) => made === turns.now
}));

// How the head is asked for is the test's own: the real one asks a node
// (head.ts), through the config the layer was told
const asked = vi.hoisted(() => ({
	ask: (_chain: number): Promise<{ number: bigint; hash: `0x${string}` }> =>
		Promise.reject(new Error('No head is asked for'))
}));
vi.mock('#lib/web3state/head.js', () => ({ headOf: (chain: number) => asked.ask(chain) }));

import type { Block, Pin } from '#lib/web3state/position.js';
import { blockAt } from '../../mocks/blocks.js';
import {
	PositionModel,
	beginsTurn,
	blocksOf,
	eventsOf,
	explore,
	initial,
	numberOf,
	type BlockName,
	type Event,
	type Model,
	type Reached
} from './positionModel.js';

/**
 * The table of the block position: the real position.ts is walked to every
 * standing the model reaches (positionModel.ts) and handed every event
 * there, and must answer as the model says: which pin each call is handed,
 * which block each pin comes to be known at, how many times the head is
 * asked for, whether a pushed head is new. The model's own sentences (what
 * must hold of every event at every standing) are checked as it is explored.
 */

// The test setup loaded the layer before the mock above was made: the
// position walked is loaded anew, over the mocked turn
vi.resetModules();
const { blockTimeOf, config, configure } = await import('#lib/web3state/config.js');
const {
	askHeadAnew,
	blockLeft,
	floorOf,
	forgetPosition,
	headPushed,
	landedBy,
	minedAt,
	minedFloor,
	pinFor
} = await import('#lib/web3state/position.js');

const BLOCK_TIME = blockTimeOf(1);
const model = new PositionModel(BLOCK_TIME);

const block = (name: BlockName): Block => blockAt(BigInt(numberOf(name)), name[1] === 'a' ? 0 : 1);
const nameOf = new Map(blocksOf(3).map((name) => [block(name).hash, name]));

// The chain the app reads, for `headPushed` and `minedAt`, which take none
let reading = 1;

// The real position of one chain, driven by the model's events
function realPosition(chain = 1) {
	const asking: { answer: (head: Block) => void; fail: () => void }[] = [];
	const handed: { pin: Pin; ended: string | null }[] = [];
	let asks = 0;
	let answered = '';

	return {
		async apply(event: Event) {
			reading = chain;
			answered = '';
			if (beginsTurn(event)) turns.now++;
			const named = event.slice(-2) as BlockName;
			if (event === 'a turn ends') {
				// Nothing but the turn
			} else if (event === 'call') {
				asked.ask = () =>
					new Promise<Block>((answer, fail) => {
						asks++;
						asking.push({ answer, fail: () => fail(new Error('The head could not be asked')) });
					});
				const pin = pinFor(chain);
				let index = handed.findIndex((each) => each.pin === pin);
				if (index < 0) {
					const entry: (typeof handed)[number] = { pin, ended: null };
					index = handed.push(entry) - 1;
					pin.block.then(
						(at) => (entry.ended = nameOf.get(at.hash) ?? 'an unknown block'),
						() => (entry.ended = 'failed')
					);
				}
				answered = `, the call was handed #${index + 1}`;
			} else if (event === 'chain asked anew') {
				askHeadAnew();
			} else if (event === 'half a block') {
				vi.setSystemTime(Date.now() + BLOCK_TIME / 2);
			} else if (event.startsWith('head answers')) {
				asking.splice(event.includes('1st') ? 0 : 1, 1)[0]!.answer(block(named));
			} else if (event.startsWith('head fails')) {
				asking.splice(event.includes('1st') ? 0 : 1, 1)[0]!.fail();
			} else if (event.startsWith('pushed')) {
				headPushed(chain, block(named));
			} else if (event.startsWith('mined')) {
				minedAt(chain, block(named));
			} else {
				blockLeft(chain, block(named));
			}
			// What an answered head sets in motion has settled
			for (let turn = 0; turn < 8; turn++) await Promise.resolve();
		},
		/** An event of every chain's was handed to another: this one's latest answer is no longer the latest */
		elsewhere() {
			answered = '';
		},
		seen(): string {
			const pins = handed.map(({ pin, ended }, index) => {
				const known = pin.known ? (nameOf.get(pin.known.hash) ?? 'an unknown block') : null;
				// A pin's block is known as its promise says, and no sooner
				const says = ended === 'failed' ? ended : ended === known ? (known ?? 'asked') : null;
				return `#${index + 1} ${says ?? `known at ${known}, handed on as ${ended}`}`;
			});
			const floor = floorOf(chain);
			return `${asks} head${asks === 1 ? '' : 's'} asked for, pins [${pins.join(', ')}], floor ${floor ? (nameOf.get(floor.hash) ?? 'an unknown block') : 'none'}${answered}`;
		}
	};
}

// Every cell of the table where the real position does something else: the
// standing, the events, and the two answers.
//
// A standing is walked to by the shortest way there, so an event that leads
// to a standing already reached another way is followed no further, and what
// it left wrong in the position would go unseen where it shows only later (a
// pin dropped that the next call would have been handed). So each event is
// followed by a call, which says what pin there is, and with `events` by each
// of them that can follow it and a call after that.
async function disagreements(reached: Map<string, Reached>, events: readonly Event[] | null) {
	const found = new Map<string, string>();
	let cells = 0;
	for (const standing of reached.values()) {
		for (const event of standing.next.keys()) {
			const then = model.step(standing.model, event);
			const followed: Event[][] = events
				? events.filter((next) => model.enabled(then, next)).map((next) => [event, next])
				: [[event]];
			for (const each of followed) {
				cells++;
				forgetPosition();
				turns.now = 0;
				const real = realPosition();
				let at: Model = initial();
				for (const step of standing.path) {
					await real.apply(step);
					at = model.step(at, step);
				}
				const taken: Event[] = [];
				for (const step of [...each, 'call' as const]) {
					if (!model.enabled(at, step)) break;
					await real.apply(step);
					at = model.step(at, step);
					taken.push(step);
					const [expected, got] = [model.seen(at), real.seen()];
					if (expected === got) continue;
					const cell = `${standing.signature}  --${taken.join(', ')}-->`;
					if (!found.has(cell))
						found.set(
							cell,
							`${cell}\n    the model:    ${expected}\n    the position: ${got}\n    reached by: ${[...standing.path, ...taken].join(', ')}`
						);
					break;
				}
			}
		}
	}
	return { cells, found: [...found.values()] };
}

// Which of the model's own sentences an event breaks, at any standing
function brokenSentences(reached: Map<string, Reached>): string[] {
	const found: string[] = [];
	for (const standing of reached.values()) {
		for (const event of standing.next.keys()) {
			for (const sentence of model.broken(standing.model, event, model.step(standing.model, event)))
				found.push(`${sentence}\n    at: ${standing.signature}\n    by: ${event}`);
		}
	}
	return found;
}

// A seeded sequence of numbers from 0 up to 1, the same on every run
function seeded(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
	};
}

// The table as text: a row for each standing, and for each event the row it
// leads to, with `+` where the event asks for the head
function printed(reached: Map<string, Reached>, events: readonly Event[]) {
	const rows = [...reached.values()];
	const rowOf = new Map(rows.map((row, index) => [row.signature, index + 1]));
	const pin = (m: Model) => {
		if (!m.pin) return 'no pin';
		const age = model.age(m);
		return [
			m.pin.known ? `pin at ${m.pin.known}` : 'pin asked for',
			m.pin.pushed ? 'pushed' : null,
			m.pin.turn === m.turn ? 'this turn' : null,
			age === 0 ? 'just learnt' : age === 1 ? 'half a block old' : 'a block old'
		]
			.filter((part) => part !== null)
			.join(', ');
	};
	return rows
		.map((row, index) => {
			const m = row.model;
			const waiting = m.asking.filter((each) => each !== m.pin).length;
			const says = [
				pin(m),
				`floor ${m.floor ?? 'none'}`,
				`learnt ${Object.values(m.learnt).join(' ') || 'nothing'}`,
				...(waiting > 0
					? [`${waiting} head${waiting === 1 ? '' : 's'} asked for by a pin since replaced`]
					: [])
			].join('; ');
			const cells = events.map((event) => {
				const to = row.next.get(event);
				if (to === undefined) return `${event}: can't`;
				const after = model.step(m, event);
				// The newest block learnt is another: the block clock beats for it
				const answer = after.floor !== null && after.floor !== m.floor ? '!' : '';
				return `${event}: ${after.asks > m.asks ? '+' : ''}${rowOf.get(to)}${answer}`;
			});
			return `${index + 1}. ${says}\n   ${cells.join(' | ')}`;
		})
		.join('\n\n');
}

// More standings than this and the exploration was cut short
const LIMIT = 200_000;

describe('the table of the block position', () => {
	const chainBefore = config.chain;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		configure({ chain: { id: () => reading } });
		reading = 1;
	});

	afterEach(() => {
		forgetPosition();
		configure({ chain: chainBefore });
		vi.useRealTimers();
	});

	describe.each([1, 2, 3] as const)(
		'in a world of %i block numbers, two blocks at each',
		(numbers) => {
			const reached = explore(model, eventsOf(numbers), LIMIT);

			it('reaches every standing there is', () => {
				expect(reached.size).toBeLessThan(LIMIT);
				expect(reached.size).toBeGreaterThan(numbers * 10);
			});

			it('keeps, at every event of every standing, each sentence that must hold', () => {
				expect(brokenSentences(reached).slice(0, 5).join('\n\n')).toBe('');
			});

			// Worlds of one and two numbers hold every way a block can stand to
			// the floor (above it, at it, below it, at a number learnt or not): a
			// third number adds standings and no new kind, so there each event is
			// followed by the call alone
			it(
				numbers < 3
					? 'does what the model says in every standing at every event, and at every event after it'
					: 'does what the model says in every standing at every event',
				async () => {
					const { cells, found } = await disagreements(
						reached,
						numbers < 3 ? eventsOf(numbers) : null
					);

					expect(cells).toBeGreaterThan(reached.size);
					expect(found.slice(0, 5).join('\n\n')).toBe('');
				},
				600_000
			);
		}
	);

	// A standing is walked to by the shortest way there, and the table can't
	// say that every other way leaves the position the same. Long walks of
	// events picked by a seeded draw say it of the ways they take, on two
	// chains at once, each of which must go as if the other were not there
	it('does so along 400 long walks of two chains at once, neither of which moves the other', async () => {
		const events = eventsOf(3);
		const draw = seeded(20261202);
		const found: string[] = [];
		let steps = 0;

		for (let walk = 0; walk < 400 && found.length === 0; walk++) {
			forgetPosition();
			const chains = [1, 2].map((chain) => ({ real: realPosition(chain), at: initial() }));
			const taken: string[] = [];
			for (let step = 0; step < 60; step++) {
				const chain = chains[Math.floor(draw() * 2)]!;
				const possible = events.filter((event) => model.enabled(chain.at, event));
				// A call is what shows where the position stands: one event in three
				const event =
					draw() < 1 / 3 && possible.includes('call')
						? 'call'
						: possible[Math.floor(draw() * possible.length)]!;
				taken.push(`${chain === chains[0] ? 'chain 1' : 'chain 2'}: ${event}`);
				await chain.real.apply(event);
				chain.at = model.step(chain.at, event);
				// One clock and one turn for both, and the chain is asked anew for
				// both: neither is one chain's
				const shared =
					event === 'half a block' || event === 'chain asked anew'
						? event
						: beginsTurn(event)
							? 'a turn ends'
							: null;
				if (shared) {
					for (const other of chains) {
						if (other === chain) continue;
						other.at = model.step(other.at, shared);
						other.real.elsewhere();
					}
				}
				steps++;
				const wrong = chains.find((each) => model.seen(each.at) !== each.real.seen());
				if (wrong) {
					found.push(
						`the model:    ${model.seen(wrong.at)}\n    the position: ${wrong.real.seen()}\n    after: ${taken.join(', ')}`
					);
					break;
				}
			}
		}

		expect(found.join('\n\n')).toBe('');
		expect(steps).toBeGreaterThan(20_000);
	}, 120_000);

	// One table is printed, for whoever reads it: the smallest world, whose
	// two blocks are one number's, with one head asked for at a time
	it('is printed, for a world of one block number, as positionTable.md says', async () => {
		const events = eventsOf(1).filter((event) => !event.includes('2nd'));
		const reached = explore(model, events, LIMIT);

		await expect(
			`# The block position, in a world of one block number\n\nEvery standing the position of a chain can be in when the chain has two blocks, \`1a\` and \`1b\`, of one number (so one is the other reorganised away), and one head is asked for at a time. Each standing is numbered, with the standing each event leads to: \`+\` where the event asks for the head, \`!\` where the newest block learnt (the floor) moves to another, which the block clock beats for once. A call and the chain asked anew come in the turn it is (what the app does in one go); every other event comes in a new turn, and \`a turn ends\` ends one with nothing else. \`this turn\`: the pin was asked for or learnt in the turn it is, so the chain asked anew keeps it. Printed by \`positionTable.test.ts\` from \`positionModel.ts\`; the test walks worlds of two and three numbers the same way, which are too long to print.\n\n\`\`\`text\n${printed(reached, events)}\n\`\`\`\n`
		).toMatchFileSnapshot('./positionTable.md');
	});
	// What a source that is no node of the chain is told, and what a send
	// waits for the reads to reach (minedFloor): it moves for nothing but a
	// transaction mined, so it is walked on its own
	describe('the block a transaction was last mined in', () => {
		it('is the highest of those mined, and the first of that number, in every order of three blocks', () => {
			const blocks = blocksOf(3);
			for (const first of blocks)
				for (const second of blocks)
					for (const third of blocks) {
						forgetPosition();
						expect(minedFloor(1)).toBeNull();
						let highest: BlockName | null = null;
						for (const name of [first, second, third]) {
							minedAt(1, block(name));
							if (highest === null || numberOf(name) > numberOf(highest)) highest = name;
							expect(minedFloor(1), [first, second, third].join(', ')).toEqual(block(highest));
						}
					}
		});

		it("is each chain's own", () => {
			minedAt(2, block('3a'));
			expect(minedFloor(1)).toBeNull();

			minedAt(1, block('1a'));

			expect(minedFloor(1)).toEqual(block('1a'));
			expect(minedFloor(2)).toEqual(block('3a'));
		});

		it('is not moved by a head, pushed or asked for, or by a block that left', async () => {
			minedAt(1, block('1a'));

			headPushed(1, block('3a'));
			asked.ask = async () => block('3b');
			await pinFor(1).block;
			blockLeft(1, block('1a'));

			expect(minedFloor(1)).toEqual(block('1a'));
		});

		// The count that finds them landed was made at a block learnt before it
		// answered, which may have left the chain since
		it('is moved by ones found landed as well, which move nothing the calls are made at', () => {
			headPushed(1, block('2a'));
			headPushed(1, block('2b'));

			landedBy(1, block('2a'));

			expect(minedFloor(1)).toEqual(block('2a'));
			expect(floorOf(1)).toEqual(block('2b'));
			asked.ask = () => Promise.reject(new Error('No head is asked for'));
			expect(pinFor(1).known).toEqual(block('2b'));

			landedBy(1, block('1a'));
			expect(minedFloor(1)).toEqual(block('2a'));
		});
	});

	// The worlds walked have three numbers at most, so nothing in them is
	// ever forgotten: how many blocks are remembered is said here
	describe('remembers the last 64 blocks learnt', () => {
		const pinned = () => {
			asked.ask = () => Promise.reject(new Error('No head is asked for'));
			return pinFor(1).known;
		};

		// Block 1, then the head at 100, then as many blocks below it as `more`
		const learn = (more: number) => {
			minedAt(1, blockAt(1n));
			minedAt(1, blockAt(100n));
			for (let number = 2n; number < 2n + BigInt(more); number++) minedAt(1, blockAt(number));
		};

		it('takes another block at the oldest of 64 numbers for the chain reorganised', () => {
			learn(62);
			expect(pinned()).toEqual(blockAt(100n));

			minedAt(1, blockAt(1n, 1));

			expect(pinned()).toEqual(blockAt(1n, 1));
		});

		it('takes it for a node that lags once a 65th number was learnt', () => {
			learn(63);

			minedAt(1, blockAt(1n, 1));

			expect(pinned()).toEqual(blockAt(100n));
		});

		// The floor's own number is forgotten like any other, and the floor
		// still says which block of that number was read at
		it('takes another block at the number of the floor for the chain reorganised, that number forgotten or not', () => {
			minedAt(1, blockAt(100n));
			for (let number = 1n; number <= 64n; number++) minedAt(1, blockAt(number));
			expect(pinned()).toEqual(blockAt(100n));

			minedAt(1, blockAt(100n, 1));

			expect(pinned()).toEqual(blockAt(100n, 1));
		});
	});
});
