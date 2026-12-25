import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chainHeadSeen, everyBlock, sharedRequest } from '#lib/web3state/index.js';
import { floorOf, minedAt, pinFor } from '#lib/web3state/position.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import { blockAt, headAt } from '../../mocks/blocks.js';
import { config, configure, blockTimeOf } from '#lib/web3state/config.js';
import { testClient } from '../../mocks/testClient.js';

// How the head is asked for is the test's own: the real one asks a node
// (head.ts), through the config the layer was told
const asked = vi.hoisted(() => ({
	ask: (_chain: number): Promise<{ number: bigint; hash: `0x${string}` }> =>
		Promise.reject(new Error('No head is asked for'))
}));
vi.mock('#lib/web3state/head.js', () => ({ headOf: (chain: number) => asked.ask(chain) }));

// The timings the layer was told (tests/setup.ts)
const BLOCK_TIME_MS = blockTimeOf(1);

describe('the block clock', () => {
	const stops: (() => void)[] = [];
	const watch = (tick: () => void) => stops.push(everyBlock(tick));

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		for (const stop of stops.splice(0)) stop();
		emptyCache();
		vi.useRealTimers();
	});

	// The chain's head as the test says it is, and how many times it was
	// asked for: the layer is told how a head is asked, as chain.ts tells it
	let head = 1_000n;
	let asks = 0;
	let failing = false;
	const askHead = async () => {
		asks++;
		if (failing) throw new Error('The head could not be asked');
		return blockAt(head);
	};
	const aCall = () => pinFor(1);
	beforeEach(() => {
		asked.ask = askHead;
		head = 1_000n;
		asks = 0;
		failing = false;
	});

	it('ticks everything on one beat, once a block time', async () => {
		const first = vi.fn();
		const second = vi.fn();
		watch(first);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
		watch(second);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
		expect(first).toHaveBeenCalledTimes(1);
		expect(second).toHaveBeenCalledTimes(1);
		head++;
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(second).toHaveBeenCalledTimes(2);
	});

	// A block's time is a chain's own (its chain in the config says it), so
	// the timer started on one chain goes by another's once the app reads it
	it('goes by the block time of the chain the app has turned to, from its next tick', async () => {
		const told = { wagmi: config.wagmi, chain: config.chain };
		let reading = 1;
		configure({
			wagmi: {
				chains: [{ id: 1 }, { id: 10, blockTime: 2_000 }],
				getClient: () => testClient
			} as never,
			chain: { id: () => reading }
		});
		try {
			watch(() => {});
			reading = 10;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			const before = asks;

			await vi.advanceTimersByTimeAsync(3 * 2_000);

			expect(asks - before).toBe(3);
			expect(vi.getTimerCount()).toBe(1);
		} finally {
			configure(told);
		}
	});

	it('runs no timer once the last tick stops', () => {
		const before = vi.getTimerCount();
		const stop = everyBlock(() => {});
		const other = everyBlock(() => {});
		expect(vi.getTimerCount()).toBe(before + 1);
		stop();
		stop();
		expect(vi.getTimerCount()).toBe(before + 1);
		other();
		expect(vi.getTimerCount()).toBe(before);
	});

	describe('where no head is pushed', () => {
		// The clock asks through the config the layer was told, as a call does.
		// Until 2026-12-24 it asked as the last call made had asked, so with no
		// call made yet it asked for nothing and beat at each block's time: a
		// page that shows only what is on the beat was read twice for one block
		it('asks for the head before any call was made, and beats once for the block it is told', async () => {
			const tick = vi.fn();
			watch(tick);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(asks).toBe(1);
			expect(tick).toHaveBeenCalledTimes(1);
			expect(aCall().known).toEqual(blockAt(head));

			// The same block a block's time later: asked for, and no beat
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(asks).toBe(2);
			expect(tick).toHaveBeenCalledTimes(1);
		});

		it('asks for the head once a block time, and beats for each new block, with its calls made at it', async () => {
			const handed: bigint[] = [];
			watch(() => void aCall().block.then((block) => handed.push(block.number)));
			// Half a block before the timer's first beat, as a page comes to show something
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			await aCall().block;
			expect(asks).toBe(1);

			// The block a call learnt is beaten, with no head asked for
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(handed).toEqual([1_000n]);
			expect(asks).toBe(1);

			// The same block: no beat
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(handed).toEqual([1_000n]);
			expect(asks).toBe(2);

			// A new one: a beat, whose calls are made at the head the timer asked for
			head++;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(handed).toEqual([1_000n, 1_001n]);
			expect(asks).toBe(3);
		});

		it("beats all the same where the head can't be asked, and the beat's calls ask for it", async () => {
			const tick = vi.fn(() => void aCall().block.catch(() => {}));
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			await aCall().block;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(1);

			failing = true;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
			// The timer's, then the beat's call's
			expect(asks).toBe(3);
		});

		it("beats for the block a transaction was mined in, at the timer's next beat, once", async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			await aCall().block;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(1);

			head++;
			minedAt(1, blockAt(head));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
		});
	});

	// An app of several chains follows each it reads, and the subscription to
	// the one it has left may push once more before it is closed. Filed under
	// the chain the app had turned to, that head was a block its nodes don't
	// have: every read of the chain failed from then on
	describe('where the head pushed is of another chain than the app reads', () => {
		const told = config.chain;
		const other = (number: bigint) => ({ chainId: 10, ...blockAt(number) });
		let reading = 1;
		beforeEach(() => {
			reading = 1;
			configure({ chain: { id: () => reading } });
		});
		afterEach(() => configure({ chain: told }));

		it('beats nothing, and leaves the calls where they are', () => {
			const tick = vi.fn();
			watch(tick);
			chainHeadSeen(headAt(100n));
			expect(tick).toHaveBeenCalledTimes(1);

			chainHeadSeen(other(9_000n));

			expect(tick).toHaveBeenCalledTimes(1);
			expect(floorOf(1)).toEqual(blockAt(100n));
			expect(aCall().known).toEqual(blockAt(100n));
			expect(asks).toBe(0);
		});

		it('is the head of its own chain, once the app turns to that', () => {
			chainHeadSeen(other(9_000n));

			reading = 10;

			expect(pinFor(10).known).toEqual(blockAt(9_000n));
			expect(asks).toBe(0);
		});

		// The timer stands by where heads are pushed: not for another's
		it('has the head of the chain the app reads asked for all the same', async () => {
			const tick = vi.fn();
			watch(tick);
			await aCall().block;
			for (let blocks = 1; blocks <= 3; blocks++) {
				head++;
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1_000);
				chainHeadSeen(other(9_000n + BigInt(blocks)));
				await vi.advanceTimersByTimeAsync(1_000);
				expect(tick).toHaveBeenCalledTimes(blocks);
			}
		});
	});

	// Where the heads are pushed the beat is the chain's own: everything is
	// read as a block lands, and the timer stands by
	describe('where the head is pushed', () => {
		const nextHead = () => (head += 1n);

		it('beats as a head later than any pushed is pushed, and not for one pushed again or an earlier one', () => {
			const tick = vi.fn();
			watch(tick);

			chainHeadSeen(headAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(1);
			chainHeadSeen(headAt(head));
			chainHeadSeen(headAt(head - 1n));
			expect(tick).toHaveBeenCalledTimes(1);
			chainHeadSeen(headAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(2);
		});

		// One tick's bug kept everything after it on the beat from being read, at
		// that block and at every one after, and was thrown at whoever pushed the head
		it('calls the others when one throws, or rejects, at each block, and reports it', async () => {
			const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
			const thrown = new Error('a bug in a tick');
			const rejected = new Error('a bug in what it waits for');
			const after = vi.fn();
			watch(() => {
				throw thrown;
			});
			watch(() => Promise.reject(rejected));
			watch(after);

			chainHeadSeen(headAt(nextHead()));
			chainHeadSeen(headAt(nextHead()));
			await vi.advanceTimersByTimeAsync(0);

			expect(after).toHaveBeenCalledTimes(2);
			expect(reported.mock.calls.map(([, error]) => error)).toEqual([
				thrown,
				thrown,
				rejected,
				rejected
			]);
			reported.mockRestore();
		});

		// The chain reorganised: the node pushes the blocks of the branch it
		// turned to, at numbers already pushed
		it('beats for another block at a number already pushed, and for each that follows it', () => {
			const tick = vi.fn();
			watch(tick);
			const first = nextHead();
			const second = nextHead();
			chainHeadSeen(headAt(first));
			chainHeadSeen(headAt(second));
			expect(tick).toHaveBeenCalledTimes(2);

			chainHeadSeen(headAt(first, 1));
			expect(tick).toHaveBeenCalledTimes(3);
			chainHeadSeen(headAt(first, 1));
			expect(tick).toHaveBeenCalledTimes(3);
			chainHeadSeen(headAt(second, 1));
			expect(tick).toHaveBeenCalledTimes(4);
		});

		// A request names no block (a subgraph query, an API's JSON): each block
		// beaten asks it anew, though it was sent less than a block time ago
		it('has a request that names no block asked anew for each block beaten, however soon after the last', async () => {
			const send = vi.fn(async () => 'stats');
			watch(() => void sharedRequest(['api', 'stats'], send));
			chainHeadSeen(headAt(nextHead()));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 4);

			chainHeadSeen(headAt(nextHead()));
			await vi.advanceTimersByTimeAsync(0);

			expect(send).toHaveBeenCalledTimes(2);
		});

		// How long the socket may be quiet is a block of the chain, as its
		// chain in the config says it: 2 s on a chain of 2 s blocks, not 12
		it('asks for the head once none was pushed for a block’s time of the chain', async () => {
			const told = config.wagmi;
			configure({
				wagmi: { chains: [{ id: 1, blockTime: 2_000 }], getClient: () => testClient } as never
			});
			try {
				const tick = vi.fn();
				watch(tick);
				chainHeadSeen(headAt(nextHead()));
				head++;

				await vi.advanceTimersByTimeAsync(2_000);

				expect([tick.mock.calls.length, asks]).toEqual([2, 1]);
			} finally {
				configure({ wagmi: told });
			}
		});

		it('adds no beat of the timer while a head is pushed each block', async () => {
			const tick = vi.fn();
			watch(tick);

			// Out of step with the timer, as a chain is
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			for (let blocks = 1; blocks <= 3; blocks++) {
				chainHeadSeen(headAt(nextHead()));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				expect(tick).toHaveBeenCalledTimes(blocks);
			}
		});

		// Block 1 is pushed 11.8 s after the timer started, block 2 12.5 s
		// after that: the timer finds no head pushed for a block's time and
		// asks, while the node answers with block 1 still. One clock, the
		// socket's or the timer's, beat each, so block 1 was read twice
		it('beats once for a block pushed a moment after the timer found none pushed for a block time', async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(11_800);
			chainHeadSeen(headAt(nextHead()));
			aCall();
			expect(tick).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(12_500);
			expect(asks).toBe(1);
			expect(tick).toHaveBeenCalledTimes(1);
			chainHeadSeen(headAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(2);
		});

		it('beats on the timer again once no head has been pushed for a block time', async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			chainHeadSeen(headAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(1);

			// The socket has gone quiet: the timer's next beat is half a block
			// after the head, and asks nothing; the one after asks, and beats
			// for the new head it finds
			aCall();
			nextHead();
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			expect(tick).toHaveBeenCalledTimes(1);
			expect(asks).toBe(0);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(asks).toBe(1);
			expect(tick).toHaveBeenCalledTimes(2);
		});

		it('does not beat for a head pushed while the tab is hidden, and beats for it as it shows again', async () => {
			const tick = vi.fn();
			watch(tick);
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
			try {
				chainHeadSeen(headAt(nextHead()));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				expect(tick).not.toHaveBeenCalled();
			} finally {
				Reflect.deleteProperty(document, 'hidden');
			}
			document.dispatchEvent(new Event('visibilitychange'));
			expect(tick).toHaveBeenCalledTimes(1);

			chainHeadSeen(headAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(2);
		});
	});
});
