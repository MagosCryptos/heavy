import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { flushSync } from 'svelte';
import { waitingTransactions, Web3Flow } from '#lib/web3state/index.js';
import { invalidate, onInvalidate } from '#lib/web3state/invalidation.js';
import { noteMinedTransaction } from '#lib/web3state/nonces.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';
import { tellSending } from '../../mocks/sending.js';
import {
	answers,
	begins,
	EVENTS,
	found,
	nodeOf,
	says,
	step,
	waits,
	type Event,
	type Node,
	type Seen,
	type Truth
} from './waitingModel.js';

/**
 * The table of an account's waiting transactions: the real count, shown as a
 * banner shows it, and a real flow held behind it, walked through every
 * sequence of up to four events over a chain the test keeps, must show what
 * the model says (waitingModel.ts), ask for no more counts than it says, and
 * have everything read again as often. What the sentences of the rule say is
 * checked of every walk as well, against the chain itself and whatever the
 * model says.
 */

const beats = vi.hoisted(() => new Set<() => void>());
vi.mock('#lib/web3state/blockClock.js', () => ({
	everyBlock: (tick: () => void) => {
		beats.add(tick);
		return () => beats.delete(tick);
	}
}));

const ACCOUNT = '0x00000000000000000000000000000000000a11ce' as const;
const ANOTHER = '0x0000000000000000000000000000000000000b0b' as const;

// The chain, the node that answers for it, and how many counts it was asked for
const chain = vi.hoisted(() => ({
	ask: (_address: string, _blockTag: string): number => 0,
	nonces: new Map<string, number>()
}));
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	getTransactionCount: async (
		_config: unknown,
		{ address, blockTag }: { address: string; blockTag: string }
	) => chain.ask(address, blockTag),
	getTransaction: async (_config: unknown, { hash }: { hash: string }) => ({
		nonce: chain.nonces.get(hash)!
	})
}));

let connected = $state<`0x${string}`>(ACCOUNT);
let signerChanged: () => void = () => {};
let rounds = 0;

/** Lets everything asked for land: every answer comes in microtasks */
async function lands() {
	for (let turn = 0; turn < 50; turn++) await Promise.resolve();
	flushSync();
	for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

/** What the real count and flow show after each event, and the chain as it then stood */
async function walk(truthAtFirst: Truth, events: readonly Event[]) {
	const truth = { ...truthAtFirst };
	let node: Node = 'has everything';
	let counts = 0;
	// The most transactions sent that any answer has shown, and the count mined
	// the latest of the app's own makes sure of
	let mostShown = 0;
	let ownMined = 0;
	chain.ask = (address, blockTag) => {
		if (blockTag === 'pending') counts++;
		if (address !== ACCOUNT) return 3;
		const answer = answers(truth, node);
		if (!answer) throw new Error('The node is down');
		mostShown = Math.max(mostShown, blockTag === 'pending' ? answer.pending : 0);
		return blockTag === 'pending' ? answer.pending : answer.latest;
	};
	connected = ACCOUNT;
	let flow: Web3Flow | null = null;
	const stop = show(() => waitingTransactions.count);
	await lands();

	const seen: { real: Seen; truth: Truth; mostShown: number; ownMined: number }[] = [];
	for (const event of events) {
		counts = 0;
		rounds = 0;
		node = nodeOf(event);
		if (event === 'one is sent elsewhere') truth.sent++;
		else if (event === 'the oldest is mined') truth.mined = Math.min(truth.sent, truth.mined + 1);
		else if (event === 'one of the app’s own is mined') {
			const hash = `0x${truth.sent.toString(16).padStart(64, '0')}` as const;
			chain.nonces.set(hash, truth.sent);
			truth.mined = truth.sent = ownMined = truth.sent + 1;
			// As the layer's transaction does once it is mined
			noteMinedTransaction({ from: ACCOUNT, transactionHash: hash });
			void invalidate([]);
		} else if (event === 'a flow is built') {
			if (connected === ACCOUNT) {
				flow?.stop();
				flow = new Web3Flow({
					label: 'Deposit',
					account: ACCOUNT,
					steps: async () => [],
					invalidates: [],
					review: true
				});
				void flow.run();
			}
		} else if (event === 'the wallet switches') {
			connected = connected === ACCOUNT ? ANOTHER : ACCOUNT;
			flushSync();
			signerChanged();
		} else for (const beat of [...beats]) beat();
		await lands();
		const status = flow?.status;
		seen.push({
			real: {
				count: waitingTransactions.count,
				flow:
					status === undefined
						? 'none'
						: status === 'review'
							? 'on its review'
							: status === 'error' && flow!.spent
								? 'spent'
								: (status as Seen['flow']),
				heldBehind: flow?.waiting ?? null,
				counts,
				rounds
			},
			truth: { ...truth },
			mostShown,
			ownMined
		});
	}
	flow?.stop();
	stop();
	emptyCache();
	return seen;
}

const FIRST: Record<string, Truth> = {
	'With none waiting': { sent: 5, mined: 5 },
	'With one waiting': { sent: 6, mined: 5 }
};

/** Every sequence of `length` events */
const sequences = (length: number): Event[][] =>
	length === 0
		? [[]]
		: sequences(length - 1).flatMap((before) => EVENTS.map((event) => [...before, event]));

describe('the table of an account’s waiting transactions', () => {
	let unhook: () => void;
	beforeAll(() =>
		tellSending({
			signer: {
				account: () => connected,
				chainId: () => 1,
				onChange: (changed) => {
					signerChanged = changed;
					return () => (signerChanged = () => {});
				}
			}
		})
	);
	beforeEach(() => {
		// What retries a count that failed waits for longer than any walk
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		// A read that names a tag is read again only when nothing says what changed
		unhook = onInvalidate('legacy', () => void rounds++);
	});
	afterEach(() => {
		unhook();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	describe.each(Object.entries(FIRST))('%s', (_name, truth) => {
		it('shows, counts and reads again as the model says, after every sequence of four events', async () => {
			const differs: string[] = [];
			const broken: string[] = [];
			const all = sequences(4);

			for (const events of all) {
				const walked = await walk(truth, events);
				let standing = begins(truth);
				let before = waits(standing);
				for (const [i, { real, ...then }] of walked.entries()) {
					const made = step(standing, events[i]!);
					standing = made.after;
					const at = events.slice(0, i + 1).join('; ');
					const [model, is] = [says(found(made)), says(real)];
					if (model !== is) differs.push(`${at}\n    the model: ${model}\n    the layer: ${is}`);

					const breaks = (sentence: string) => broken.push(`${sentence}: ${at}\n    ${is}`);
					const down = nodeOf(events[i]!) === 'down';
					const here = standing.connected;
					if (here && real.count === 0 && then.truth.mined < then.mostShown)
						breaks('says none wait while one it was shown is not mined');
					if (here && real.count > then.truth.sent - then.ownMined)
						breaks('says one waits that the app saw mined');
					if (real.rounds !== (here && before > 0 && real.count === 0 ? 1 : 0))
						breaks('everything is read again once as they land, and at no other time');
					if (real.counts > 1 + real.rounds) breaks('counts more than once for one event');
					if (real.heldBehind !== null && real.heldBehind !== real.count)
						breaks('the flow and the banner show two counts');
					if (real.flow === 'held' && real.count === 0 && !down)
						breaks('a flow is held behind nothing');
					if (here) before = real.count;
				}
				if (differs.length + broken.length > 50) break;
			}

			expect(differs.slice(0, 6).join('\n\n')).toBe('');
			expect(broken.slice(0, 6).join('\n\n')).toBe('');
			expect(all).toHaveLength(EVENTS.length ** 4);
		}, 300_000);
	});

	it('is printed as waitingTable.md says', async () => {
		const lines = Object.entries(FIRST).flatMap(([name, truth]) => [
			`## ${name}\n`,
			...sequences(2).map((events) => {
				let made: ReturnType<typeof step> | null = null;
				for (const event of events) made = step(made?.after ?? begins(truth), event);
				return `- ${events.join('; then ')}: ${says(found(made!))}`;
			}),
			''
		]);
		await expect(
			`# An account’s transactions waiting to be mined\n\nWhat is shown after two events, the first count made: how many wait (what a banner shows of the connected account), where a flow made for the account stands, how many counts the second event took, and whether it had everything read again. Printed by \`waitingTable.svelte.test.ts\` from \`waitingModel.ts\`.\n\n${lines.join('\n')}`
		).toMatchFileSnapshot('./waitingTable.md');
	});
});
