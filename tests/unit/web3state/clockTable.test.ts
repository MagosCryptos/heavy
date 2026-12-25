import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// How the head is asked for is the test's own: the real one asks a node
// (head.ts), through the config the layer was told
const asked = vi.hoisted(() => ({
	ask: (_chain: number): Promise<{ number: bigint; hash: `0x${string}` }> =>
		Promise.reject(new Error('No head is asked for'))
}));
vi.mock('#lib/web3state/head.js', () => ({ headOf: (chain: number) => asked.ask(chain) }));

import { config, configure, blockTimeOf } from '#lib/web3state/config.js';
import { chainHeadSeen, everyBlock, forgetBeats } from '#lib/web3state/blockClock.js';
import {
	floorOf,
	forgetPosition,
	minedAt,
	pinFor,
	type Block as RealBlock,
	type Pin
} from '#lib/web3state/position.js';
import { blockAt } from '../../mocks/blocks.js';
import {
	broken,
	initial,
	probed,
	says,
	sequencesOf,
	step,
	type Beat,
	type Block,
	type Event as ClockEvent,
	type Model
} from './clockModel.js';

/**
 * The table of the block clock: the real clock and the real position.ts,
 * with a socket, a chain and a tab the test scripts, are walked through every
 * sequence of events (clockModel.ts) and then a block's time more, and must
 * beat as the model says: for which block each beat was, where its calls
 * were made, how many heads were asked for. The rule's sentences are checked
 * of every walk, whatever the model says, and of the model itself.
 */

const BLOCK_TIME = blockTimeOf(1);
const real = (block: Block): RealBlock => blockAt(BigInt(block.number), block.branch);
// The branch is the first digit of the hash (blocks.ts)
const named = (block: RealBlock | null): Block | null =>
	block === null ? null : { number: Number(block.number), branch: parseInt(block.hash[2]!, 16) };

const settle = async () => {
	for (let turn = 0; turn < 8; turn++) await Promise.resolve();
};

const hide = (hidden: boolean) => {
	if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
	else Reflect.deleteProperty(document, 'hidden');
};

// The real clock, walked through `events`
async function walk(events: readonly ClockEvent[]) {
	forgetPosition();
	forgetBeats();
	const chain: Record<number, number> = { 1: 0 };
	let head: Block = { number: 1, branch: 0 };
	let pushed: Block | null = null;
	let failing = false;
	let asks = 0;
	const askHead = async () => {
		asks++;
		if (failing) throw new Error('The head could not be asked');
		return real(head);
	};
	asked.ask = askHead;
	const next = () => {
		head = { number: head.number + 1, branch: 0 };
		chain[head.number] = 0;
		return head;
	};
	const push = (block: Block) => {
		pushed = block;
		chainHeadSeen({ chainId: 1, ...real(block) });
	};

	// What each beat was handed, and in which event
	const beats: { floor: Block | null; pin: Pin; event: number }[] = [];
	let at = -1;
	const stop = everyBlock(() =>
		beats.push({ floor: named(floorOf(1)), pin: pinFor(1), event: at })
	);
	try {
		// Block 1a, learnt by a read half a block before the timer's first beat
		await vi.advanceTimersByTimeAsync(BLOCK_TIME / 2);
		await pinFor(1).block;

		const asksBy: { event: ClockEvent; asks: number }[] = [];
		for (const [index, event] of events.entries()) {
			at = index;
			const before = asks;
			if (event === 'pushed the next block') push(next());
			else if (event === 'pushed again') push(pushed!);
			else if (event === 'pushed the block before') {
				const number = head.number - 1;
				push({ number, branch: chain[number]! });
			} else if (event === 'pushed a reorganised head') {
				head = { number: head.number, branch: head.branch + 1 };
				chain[head.number] = head.branch;
				push(head);
			} else if (event === 'mined in the next block') minedAt(1, real(next()));
			else if (event === 'hidden') hide(true);
			else if (event === 'shown') {
				hide(false);
				document.dispatchEvent(new Event('visibilitychange'));
			} else {
				if (event === 'a block time: the chain moved on') next();
				failing = event === "a block time: the head can't be asked";
				await vi.advanceTimersByTimeAsync(BLOCK_TIME);
				failing = false;
			}
			await settle();
			asksBy.push({ event, asks: asks - before });
		}

		const settled: (Beat & { event: number })[] = [];
		for (const beat of beats) {
			const readAt = await beat.pin.block.then(named, () => null);
			// A beat whose calls failed was for no block: only the one the
			// clock beats where the head could not be asked
			settled.push({ for: readAt === null ? null : beat.floor, readAt, event: beat.event });
		}
		return {
			outcome: { beats: settled, asks },
			floor: named(floorOf(1)),
			asksBy,
			blindBy: settled.filter((beat) => beat.for === null).map((beat) => events[beat.event]!)
		};
	} finally {
		stop();
		hide(false);
	}
}

// The model through the same events
function modelled(events: readonly ClockEvent[]) {
	let m: Model = initial();
	const asksBy: { event: ClockEvent; asks: number }[] = [];
	const blindBy: ClockEvent[] = [];
	for (const event of events) {
		const beatsBefore = m.beats.length;
		m = step(m, event);
		asksBy.push({ event, asks: m.asksNow });
		for (const beat of m.beats.slice(beatsBefore)) if (beat.for === null) blindBy.push(event);
	}
	return { m, asksBy, blindBy };
}

// Every sequence up to this many events is walked
const LONGEST = 4;

describe('the table of the block clock', () => {
	const chainBefore = config.chain;

	beforeEach(() => {
		vi.useFakeTimers();
		configure({ chain: { id: () => 1 } });
	});

	afterEach(() => {
		forgetPosition();
		forgetBeats();
		configure({ chain: chainBefore });
		vi.useRealTimers();
	});

	it.each(Array.from({ length: LONGEST }, (_, index) => index + 1))(
		'beats as the model says after every sequence of %i events, and as the rule says',
		async (length) => {
			const found: string[] = [];
			const rule: string[] = [];
			for (const events of sequencesOf(length)) {
				const walked = probed(events);
				const real = await walk(walked);
				const model = modelled(walked).m;
				if (says(real.outcome) !== says(model))
					found.push(
						`${events.join(', ')}\n    the model: ${says(model)}\n    the clock: ${says(real.outcome)}`
					);
				const broke = broken(real.outcome.beats, real.floor, real.asksBy, real.blindBy);
				if (broke.length > 0) rule.push(`${events.join(', ')}: ${broke.join('; ')}`);
			}
			expect(found.slice(0, 6).join('\n\n')).toBe('');
			expect(rule.slice(0, 6).join('\n')).toBe('');
		},
		300_000
	);

	it('has the model keep the rule after every sequence', () => {
		const rule: string[] = [];
		for (let length = 1; length <= LONGEST + 1; length++) {
			for (const events of sequencesOf(length)) {
				const { m, asksBy, blindBy } = modelled(probed(events));
				const broke = broken(m.beats, m.floor, asksBy, blindBy);
				if (broke.length > 0) rule.push(`${events.join(', ')}: ${broke.join('; ')}`);
			}
		}
		expect(rule.slice(0, 6).join('\n')).toBe('');
	}, 60_000);

	it('is printed, for sequences of two events, as clockTable.md says', async () => {
		const lines = sequencesOf(2).map(
			(events) => `- ${events.join(', then ')}: ${says(modelled(probed(events)).m)}`
		);
		await expect(
			`# The block clock, after two events\n\nWhat the block clock beats for, from block 1a, learnt by a read half a block before the timer's first beat, after each two events that can follow one another and a block's time more with the head as it stands (the tab shown first, if it was hidden): the block each beat was for, where its calls were made when that was another block, a beat for no block where the head could not be asked, and how many times the head was asked for in all (the read's included). An event comes half a block after a beat of the timer would; a block's time passes one. Printed by \`clockTable.test.ts\` from \`clockModel.ts\`; the test walks every sequence of up to ${LONGEST} events the same way.\n\n${lines.join('\n')}\n`
		).toMatchFileSnapshot('./clockTable.md');
	});
});
