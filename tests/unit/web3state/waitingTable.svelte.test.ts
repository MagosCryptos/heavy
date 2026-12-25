import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { flushSync } from 'svelte';
import { waitingTransactions, Web3Flow } from '#lib/web3state/index.js';
import { invalidate, onInvalidate } from '#lib/web3state/invalidation.js';
import { noteMinedBlock } from '#lib/web3state/mining.js';
import { noteMinedTransaction } from '#lib/web3state/nonces.js';
import { headPushed, minedFloor } from '#lib/web3state/position.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';
import { blockAt, numberOf } from '../../mocks/blocks.js';
import { tellSending } from '../../mocks/sending.js';
import {
	answers,
	begins,
	EVENTS,
	found,
	nodeOf,
	POORLY_ANSWERED,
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
 * banner shows it, and a real flow held behind it, or retried after its
 * wallet gave no answer, whose own count is shown as a modal shows it, walked
 * through every sequence of up to four events over a chain the test keeps
 * (three, with one whose count is poorly answered), must show what the model
 * says (waitingModel.ts), ask for no more counts than it says, have everything
 * read again as often, and ask the wallet as often. What the sentences of the
 * rule say is checked of every walk as well, against the chain itself and
 * whatever the model says.
 *
 * The app hears of a block as its head is pushed. Where it is asked for,
 * whoever acts asks anew, so it is heard of sooner (positionTable.test.ts).
 */

const beats = vi.hoisted(() => new Set<() => void>());
vi.mock('#lib/web3state/blockClock.js', () => ({
	everyBlock: (tick: () => void) => {
		beats.add(tick);
		return () => beats.delete(tick);
	},
	// What the test kit empties after each test: this clock keeps no beat
	forgetBeats: () => {}
}));

const ACCOUNT = '0x00000000000000000000000000000000000a11ce' as const;
const ANOTHER = '0x0000000000000000000000000000000000000b0b' as const;

// The node that answers for the chain, a count of an account's transactions
// sent, or of those mined at a block
const chain = vi.hoisted(() => ({
	head: 0n,
	ask: (_address: string, _at: 'pending' | bigint | undefined): number => 0,
	nonces: new Map<string, number>()
}));
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => chain.head,
	getTransactionCount: async (
		_config: unknown,
		asked: { address: string; blockTag?: 'pending'; blockHash?: `0x${string}` }
	) =>
		// A count at a block names its hash, in which a block of the test's says its number
		chain.ask(asked.address, asked.blockTag ?? (asked.blockHash && numberOf(asked.blockHash))),
	getTransaction: async (_config: unknown, { hash }: { hash: string }) => ({
		nonce: chain.nonces.get(hash)!
	})
}));

let connected = $state<`0x${string}`>(ACCOUNT);
// The flow a modal is up for
let onScreen = $state.raw<Web3Flow | null>(null);
// What watches the wallet: the flow on screen, and one being built
const signerWatches = new Set<() => void>();
// Called as everything is read again
let round: () => void = () => {};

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
	// How many of the account's are mined at each block of the chain
	chain.head = 100n;
	const minedAt = new Map([[chain.head, truth.mined]]);
	/** A block lands, with what is mined now; the app hears of it, or not yet */
	const blockLands = (heard: boolean) => {
		truth.minedBefore = minedAt.get(chain.head)!;
		minedAt.set(++chain.head, truth.mined);
		if (!heard) return;
		truth.heard = truth.mined;
		headPushed(1, blockAt(chain.head));
	};
	let counts = 0;
	let rounds = 0;
	let from: number | null = null;
	round = () => {
		rounds++;
		// How many are mined at the block that nothing read from now on, an
		// indexer's answer neither, may be from before
		from = minedAt.get(minedFloor(1)?.number ?? 0n) ?? null;
	};
	// How many times the flow asked the wallet, which never answers
	let asks = 0;
	// How many the counts had shown sent when the flow was built, and how many
	// the account had sent when it was last cleared to ask the wallet (built,
	// or sent anyway), by when a count may not have shown it the latest
	let builtAt = 0;
	let clearedBy = 0;
	// The most transactions sent that any answer has shown, and the count mined
	// the latest of the app's own makes sure of
	let mostShown = 0;
	let ownMined = 0;
	chain.ask = (address, at) => {
		if (at === 'pending') counts++;
		if (address !== ACCOUNT) return 3;
		// At a block named, what the chain holds there; at none, at its head
		const heard = at === 'pending' || at === undefined ? truth.mined : minedAt.get(at)!;
		const answer = answers({ ...truth, heard }, node);
		if (!answer) throw new Error('The node is down');
		mostShown = Math.max(mostShown, at === 'pending' ? answer.pending : 0);
		return at === 'pending' ? answer.pending : answer.mined;
	};
	connected = ACCOUNT;
	onScreen = null;
	headPushed(1, blockAt(chain.head));
	const leaveBanner = show(() => waitingTransactions.count);
	const leaveModal = show(() => onScreen?.waiting);
	await lands();

	const seen: {
		real: Seen;
		truth: Truth;
		mostShown: number;
		ownMined: number;
		owns: number;
		builtAt: number;
		clearedBy: number;
	}[] = [];
	// How many of the app's own were mined
	let owns = 0;
	for (const event of events) {
		counts = 0;
		rounds = 0;
		from = null;
		asks = 0;
		node = nodeOf(event);
		if (event === 'one is sent elsewhere') truth.sent++;
		else if (
			event === 'the oldest is mined' ||
			event === 'the oldest is mined, in a block the app has not heard of'
		) {
			truth.mined = Math.min(truth.sent, truth.mined + 1);
			blockLands(event === 'the oldest is mined');
		} else if (
			event === 'one of the app’s own is mined' ||
			event === 'one of the app’s own is mined, for a node a block behind'
		) {
			const hash = `0x${truth.sent.toString(16).padStart(64, '0')}` as const;
			chain.nonces.set(hash, truth.sent);
			truth.mined = truth.sent = ownMined = truth.sent + 1;
			owns++;
			blockLands(true);
			// As the layer's transaction does once it is mined
			noteMinedBlock(1, { blockNumber: chain.head, blockHash: blockAt(chain.head).hash });
			noteMinedTransaction(1, { from: ACCOUNT, transactionHash: hash });
			void invalidate([]);
		} else if (event === 'a flow is built' || event === 'a flow is built, with the node down') {
			if (connected === ACCOUNT) {
				const flow = new Web3Flow({
					label: 'Deposit',
					account: ACCOUNT,
					steps: async () => [
						{
							id: 'deposit',
							label: 'Deposit',
							// The request expires on the page's side: whether the wallet sent it, nothing says
							send: async () => {
								asks++;
								throw new Error('Request expired');
							}
						}
					],
					invalidates: [],
					review: true
				});
				await flow.build();
				// On screen from then on, in place of the one before
				onScreen?.stop();
				onScreen = flow;
				void flow.run();
				builtAt = mostShown;
				clearedBy = truth.sent;
			}
		} else if (event === 'the flow’s ask goes unanswered') {
			// Sent anyway from a hold, it goes on to its review
			if (onScreen?.status === 'held') {
				onScreen.confirm();
				clearedBy = truth.sent;
				await lands();
			}
			if (onScreen?.status === 'review') onScreen.confirm();
		} else if (
			event === 'the flow is retried' ||
			event === 'the flow is retried, with the node down'
		) {
			if (onScreen?.status === 'error' && !onScreen.spent) void onScreen.retry();
		} else if (event === 'the wallet switches') {
			connected = connected === ACCOUNT ? ANOTHER : ACCOUNT;
			flushSync();
			for (const changed of [...signerWatches]) changed();
		} else {
			blockLands(true);
			for (const beat of [...beats]) beat();
		}
		await lands();
		const status = onScreen?.status;
		seen.push({
			real: {
				count: waitingTransactions.count,
				flow:
					status === undefined
						? 'none'
						: status === 'review'
							? 'on its review'
							: status === 'error'
								? onScreen!.spent
									? 'spent'
									: 'failed'
								: (status as Seen['flow']),
				heldBehind: onScreen?.waiting ?? null,
				counts,
				rounds,
				from,
				asks
			},
			truth: { ...truth },
			mostShown,
			ownMined,
			owns,
			builtAt,
			clearedBy
		});
	}
	onScreen?.stop();
	leaveModal();
	leaveBanner();
	emptyCache();
	return seen;
}

/** Where a walk begins: the chain, and the events that came before those the table goes through */
const FIRST: Record<string, { truth: Truth; first: readonly Event[] }> = {
	'With none waiting': { truth: { sent: 5, mined: 5, minedBefore: 5, heard: 5 }, first: [] },
	'With one waiting': { truth: { sent: 6, mined: 5, minedBefore: 5, heard: 5 }, first: [] },
	'With a flow whose wallet gave no answer': {
		truth: { sent: 5, mined: 5, minedBefore: 5, heard: 5 },
		first: ['a flow is built', 'the flow’s ask goes unanswered']
	}
};

/** Every sequence of `length` of the events given */
const sequences = (length: number, given: readonly Event[]): Event[][] =>
	length === 0
		? [[]]
		: sequences(length - 1, given).flatMap((before) => given.map((event) => [...before, event]));

const ALL: readonly Event[] = [...EVENTS, ...POORLY_ANSWERED];
const isPoorlyAnswered = (event: Event) => !(EVENTS as readonly Event[]).includes(event);

/** Those walked: of four events, and of three where a count of the app's own is poorly answered */
const WALKED = [
	...sequences(4, EVENTS),
	...sequences(3, ALL).filter((events) => events.some(isPoorlyAnswered))
];

describe('the table of an account’s waiting transactions', () => {
	let unhook: () => void;
	beforeAll(() =>
		tellSending({
			signer: {
				account: () => connected,
				chainId: () => 1,
				onChange: (changed) => {
					signerWatches.add(changed);
					return () => signerWatches.delete(changed);
				}
			}
		})
	);
	beforeEach(() => {
		// What retries a count that failed waits for longer than any walk
		vi.useFakeTimers();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		// A read that names a tag is read again only when nothing says what changed
		unhook = onInvalidate('legacy', () => round());
	});
	afterEach(() => {
		unhook();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	describe.each(Object.entries(FIRST))('%s', (_name, { truth, first }) => {
		it('shows, counts, reads again and asks the wallet as the model says, after every sequence of events', async () => {
			const differs: string[] = [];
			const broken: string[] = [];

			for (const last of WALKED) {
				const events = [...first, ...last];
				const walked = await walk(truth, events);
				let standing = begins(truth);
				let before = waits(standing);
				// The transactions of others (sent elsewhere, or by a wallet whose
				// answer never came) that were mined when everything was last read
				let othersRead = truth.mined;
				let failed = false;
				for (const [i, { real, ...then }] of walked.entries()) {
					const event = events[i]!;
					const made = step(standing, event);
					standing = made.after;
					const at = events.slice(0, i + 1).join('; ');
					const [model, is] = [says(found(made)), says(real)];
					if (model !== is) differs.push(`${at}\n    the model: ${model}\n    the layer: ${is}`);

					const breaks = (sentence: string) => broken.push(`${sentence}: ${at}\n    ${is}`);
					const node = nodeOf(event);
					const here = standing.connected;
					const { sent, mined, heard } = then.truth;
					if (here && real.count === 0 && heard < then.mostShown)
						breaks('says none wait while what is read is from before one it was shown');
					if (here && real.count > sent - then.ownMined)
						breaks('says one waits that the app saw mined');

					// Everything is read again when a count shows transactions of
					// others mined since it last was and none of the account's
					// waiting any more, and at no other time; and then from a block
					// that holds them
					const othersMined = heard - then.owns;
					if (real.rounds > 1) breaks('everything is read again twice for one event');
					if (real.rounds > 0 && othersMined <= othersRead)
						breaks('everything is read again though no transaction of others was mined since');
					if (here && before > 0 && real.count === 0 && real.rounds === 0)
						breaks('those that waited have landed and nothing is read again');
					if (
						here &&
						real.counts > 0 &&
						node !== 'down' &&
						othersMined > othersRead &&
						real.count === 0 &&
						real.rounds === 0
					)
						breaks('a count shows one of others mined and none waiting, and nothing is read again');
					if (real.rounds > 0 && (real.from ?? 0) < heard)
						breaks('what is read again may be from before those that landed');
					if (real.rounds > 0) othersRead = othersMined;

					// One that failed is tried again as the flow it left held is shown
					if (real.counts > 1 + real.rounds + (node === 'down' ? 1 : 0))
						breaks('counts more than once for one event');
					if (real.heldBehind !== null && real.heldBehind !== real.count)
						breaks('the flow and the banner show two counts');
					if (real.flow === 'held' && real.count === 0) breaks('a flow is held behind nothing');

					// What is shown to wait holds a flow, whether or not its own count
					// could be made
					const isBuilt =
						event === 'a flow is built' || event === 'a flow is built, with the node down';
					if (here && isBuilt && real.count > 0 && real.flow !== 'held')
						breaks('a flow is not held though one is shown to wait');

					// A flow whose wallet gave no answer asks it again only when none
					// waits and none was mined that the flow did not know sent
					const isRetried =
						event === 'the flow is retried' || event === 'the flow is retried, with the node down';
					if (isRetried && failed) {
						if (here && real.asks > 0 && real.count > 0)
							breaks('the wallet is asked again while one is shown to wait');
						if (node !== 'down') {
							if (real.asks > 0 && sent > heard)
								breaks('the wallet is asked again while one of the account’s waits');
							if (real.asks > 0 && mined > then.clearedBy)
								breaks('the wallet is asked again though one the flow never saw sent was mined');
							if (here && real.asks === 0 && sent === heard && mined <= then.builtAt)
								breaks('a retry holds back though none waits and none was mined since');
						}
					} else if (event !== 'the flow’s ask goes unanswered' && real.asks > 0)
						breaks('the wallet is asked by an event that is no ask');
					if (real.asks > 1) breaks('the wallet is asked twice for one event');

					failed = real.flow === 'failed';
					if (here) before = real.count;
				}
				if (differs.length + broken.length > 50) break;
			}

			expect(differs.slice(0, 6).join('\n\n')).toBe('');
			expect(broken.slice(0, 6).join('\n\n')).toBe('');
		}, 300_000);
	});

	it('is printed as waitingTable.md says', async () => {
		const lines = Object.entries(FIRST).flatMap(([name, { truth, first }]) => [
			`## ${name}\n`,
			...sequences(2, ALL).map((events) => {
				let made: ReturnType<typeof step> | null = null;
				for (const event of [...first, ...events]) made = step(made?.after ?? begins(truth), event);
				return `- ${events.join('; then ')}: ${says(found(made!))}`;
			}),
			''
		]);
		await expect(
			`# An account’s transactions waiting to be mined\n\nWhat is shown after two events, the first count made: how many wait (what a banner shows of the connected account), where a flow made for the account stands, how many counts the second event took, whether it had everything read again, and whether the flow asked the wallet (which never answers here: whether it sent what it was asked for, nothing says). Printed by \`waitingTable.svelte.test.ts\` from \`waitingModel.ts\`.\n\n${lines.join('\n')}`
		).toMatchFileSnapshot('./waitingTable.md');
	});
});
