import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chainMoved, sharedRequest } from '#lib/web3state/calls.js';
import { config, configure, blockTimeOf } from '#lib/web3state/config.js';
import { invalidate } from '#lib/web3state/invalidation.js';
import { forgetPosition, landedBy, minedAt } from '#lib/web3state/position.js';
import { blockAt } from '../../mocks/blocks.js';
import {
	ASKERS,
	LATER,
	MEANWHILE,
	MINED,
	MINED_LATER,
	RequestModel,
	SOURCES,
	answers,
	describes,
	everyFacts,
	says,
	type Ended,
	type Facts,
	type Outcome,
	type Sent
} from './requestModel.js';

/**
 * The table of a request with a floor: the real `sharedRequest` is walked
 * through every combination of whether a transaction was mined, how the
 * source stands to that block, what happens while it is asked again, and who
 * asks, and must send what the model says and hand each reader what it says
 * (requestModel.ts): which sending answered them, naming which floor, when.
 */

const BLOCK_TIME = blockTimeOf(1);
const AGAIN = 1_000;
const model = new RequestModel(BLOCK_TIME, AGAIN);

// The chain the app reads
let reading = 1;

const behind = (thrown: unknown) => thrown instanceof Error && thrown.message === 'not reached';

// The real request, walked through what `facts` say
async function walk(
	facts: Facts
): Promise<{ outcome: Outcome; minedWhenAsked: (number | null)[] }> {
	forgetPosition();
	chainMoved();
	reading = 1;
	const began = Date.now();
	const now = () => Date.now() - began;

	const sent: Sent[] = [];
	// What a reader on `chain` sends: a request goes on being its chain's,
	// whichever chain the app has turned to since
	const sendOn =
		(chain: number) =>
		async ({ floor }: { floor: { number: bigint } | null }) => {
			const sending = { at: now(), chain, floor: floor === null ? null : Number(floor.number) };
			sent.push(sending);
			const answer = answers(facts.source, sending);
			if (answer !== 'the answer') throw new Error(answer);
			return sent.length;
		};

	const askers: (Ended | undefined)[] = [];
	// The block a transaction was last mined in, on the reader's chain, as each reader asked
	const minedWhenAsked: (number | null)[] = [];
	let mined: number | null = null;
	const ask = () => {
		const asker = askers.push(undefined) - 1;
		minedWhenAsked.push(reading === 1 ? mined : null);
		sharedRequest(['the request'], sendOn(reading), behind).then(
			(answeredBy) => (askers[asker] = { answeredBy, at: now() }),
			(thrown: Error) =>
				(askers[asker] = { failed: thrown.message as 'not reached' | 'another reason', at: now() })
		);
	};
	const mine = (block: number) => {
		minedAt(1, blockAt(BigInt(block)));
		mined = block;
	};

	if (facts.floor) mine(MINED);
	ask();
	if (facts.askers === 'two at once') ask();
	await vi.advanceTimersByTimeAsync(LATER);
	if (facts.meanwhile === 'a later transaction is mined') mine(MINED_LATER);
	if (facts.meanwhile === 'one sent from elsewhere is found to have landed') {
		// As the count that finds it does
		landedBy(1, blockAt(BigInt(MINED_LATER)));
		mined = MINED_LATER;
		void invalidate();
	}
	if (facts.meanwhile === 'the chain is changed') reading = 2;
	if (facts.meanwhile === 'the chain is asked anew') chainMoved();
	if (facts.meanwhile === 'everything is read again, with no block named') void invalidate();
	if (facts.askers === 'a second half a second later') ask();
	// Two block times on: every request has ended, or is asked no more
	await vi.advanceTimersByTimeAsync(2 * BLOCK_TIME + AGAIN);
	const sendings = sent.length;
	await vi.advanceTimersByTimeAsync(BLOCK_TIME);
	expect(sent.length, `still asked after two block times: ${describes(facts)}`).toBe(sendings);

	return {
		outcome: { sent, askers: askers.map((ended) => ended ?? { failed: 'another reason', at: -1 }) },
		minedWhenAsked
	};
}

describe('the table of a request with a floor', () => {
	const chainBefore = config.chain;

	beforeEach(() => {
		vi.useFakeTimers();
		configure({ chain: { id: () => reading } });
	});

	afterEach(() => {
		chainMoved();
		forgetPosition();
		configure({ chain: chainBefore });
		vi.useRealTimers();
	});

	it('sends what the model says and hands each reader what it says, in every combination', async () => {
		const found: string[] = [];
		const broken: string[] = [];
		const cells = everyFacts();

		for (const facts of cells) {
			const { outcome, minedWhenAsked } = await walk(facts);
			const [expected, got] = [says(model.expected(facts)), says(outcome)];
			if (expected !== got)
				found.push(`${describes(facts)}\n    the model:   ${expected}\n    the request: ${got}`);

			// What must hold whatever the model says
			for (const [asker, ended] of outcome.askers.entries()) {
				const who = `${describes(facts)} (reader ${asker + 1})`;
				const minedThen = minedWhenAsked[asker]!;
				if ('answeredBy' in ended) {
					const by = outcome.sent[ended.answeredBy - 1]!;
					if (minedThen !== null && (by.floor === null || by.floor < minedThen))
						broken.push(`answered from before the block mined when it asked: ${who}`);
				} else if (ended.failed === 'not reached') {
					// Handed to a reader only once a block's time of asking again is over
					const since = asker === 0 || facts.askers === 'two at once' ? 0 : LATER;
					if (ended.at < since + BLOCK_TIME - LATER)
						broken.push(`told the source is behind while it was still to be asked again: ${who}`);
				}
			}
			if (
				facts.meanwhile === 'the chain is changed' &&
				facts.askers === 'a second half a second later'
			) {
				const other = outcome.askers[1]!;
				// The other chain has no transaction mined: nothing holds its reader
				if (other.at !== LATER) broken.push(`held by another chain's floor: ${describes(facts)}`);
			}
		}

		expect(cells.length).toBe(2 * SOURCES.length * MEANWHILE.length * ASKERS.length);
		expect(found.slice(0, 6).join('\n\n')).toBe('');
		expect(broken.slice(0, 6).join('\n')).toBe('');
	}, 120_000);

	it('is printed as requestTable.md says', async () => {
		const lines: string[] = [];
		for (const floor of [true, false]) {
			lines.push(
				floor ? `## A transaction was mined in block ${MINED}\n` : '## No transaction was mined\n'
			);
			for (const source of floor
				? SOURCES
				: (['has the block', 'fails for another reason'] as const)) {
				lines.push(`### The source ${source}\n`);
				for (const meanwhile of MEANWHILE)
					for (const askers of ASKERS) {
						// One reader is not there to see what happens meanwhile
						if (askers !== 'a second half a second later' && meanwhile !== 'nothing') continue;
						const facts: Facts = { floor, source, meanwhile, askers };
						lines.push(
							`- asked by ${askers}${askers === 'a second half a second later' ? `, ${meanwhile === 'nothing' ? 'nothing having happened' : `after ${meanwhile}`}` : ''}: ${says(model.expected(facts))}`
						);
					}
				lines.push('');
			}
		}

		await expect(
			`# A request with a floor\n\nWhat \`sharedRequest\` sends, and what each reader is handed, for a source that is no node of the chain (a subgraph). The floor is the block the app's last transaction was mined in, which the request names; a source that has not reached it is asked again once a second for a block's time (${BLOCK_TIME / 1000} s), and its readers are kept waiting meanwhile. Each line says every sending (when, and the floor it named) and how it ended for each reader. With no transaction mined there is no floor to be behind, so only two of the sources are printed there. Printed by \`requestTable.test.ts\` from \`requestModel.ts\`.\n\n${lines.join('\n')}`
		).toMatchFileSnapshot('./requestTable.md');
	});
});
