import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chainHeadSeen, everyBlock, sharedRequest } from '#lib/web3state/index.js';
import { minedAt, pinFor } from '#lib/web3state/position.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import { blockAt } from '../../mocks/blocks.js';
import { config } from '#lib/web3state/config.js';

// The timings the layer was told (tests/setup.ts)
const { blockTimeMs: BLOCK_TIME_MS } = config;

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
	// asked for: a call made of the chain says how its head is asked
	let head = 1_000n;
	let asks = 0;
	let failing = false;
	const askHead = async () => {
		asks++;
		if (failing) throw new Error('The head could not be asked');
		return blockAt(head);
	};
	const aCall = () => pinFor(1, askHead);
	beforeEach(() => {
		asks = 0;
		failing = false;
	});

	// Before any call of the chain there is no head to ask for: the timer beats
	it('ticks everything on one beat, once a block time, before any call has been made', async () => {
		const first = vi.fn();
		const second = vi.fn();
		watch(first);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
		watch(second);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
		expect(first).toHaveBeenCalledTimes(1);
		expect(second).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(second).toHaveBeenCalledTimes(2);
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
			minedAt(blockAt(head));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
		});
	});

	// Where the heads are pushed the beat is the chain's own: everything is
	// read as a block lands, and the timer stands by
	describe('where the head is pushed', () => {
		const nextHead = () => (head += 1n);

		it('beats as a head later than any pushed is pushed, and not for one pushed again or an earlier one', () => {
			const tick = vi.fn();
			watch(tick);

			chainHeadSeen(blockAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(1);
			chainHeadSeen(blockAt(head));
			chainHeadSeen(blockAt(head - 1n));
			expect(tick).toHaveBeenCalledTimes(1);
			chainHeadSeen(blockAt(nextHead()));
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

			chainHeadSeen(blockAt(nextHead()));
			chainHeadSeen(blockAt(nextHead()));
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
			chainHeadSeen(blockAt(first));
			chainHeadSeen(blockAt(second));
			expect(tick).toHaveBeenCalledTimes(2);

			chainHeadSeen(blockAt(first, 1));
			expect(tick).toHaveBeenCalledTimes(3);
			chainHeadSeen(blockAt(first, 1));
			expect(tick).toHaveBeenCalledTimes(3);
			chainHeadSeen(blockAt(second, 1));
			expect(tick).toHaveBeenCalledTimes(4);
		});

		// A request names no block (a subgraph query, an API's JSON): each block
		// beaten asks it anew, though it was sent less than a block time ago
		it('has a request that names no block asked anew for each block beaten, however soon after the last', async () => {
			const send = vi.fn(async () => 'stats');
			watch(() => void sharedRequest(['api', 'stats'], send));
			chainHeadSeen(blockAt(nextHead()));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 4);

			chainHeadSeen(blockAt(nextHead()));
			await vi.advanceTimersByTimeAsync(0);

			expect(send).toHaveBeenCalledTimes(2);
		});

		it('adds no beat of the timer while a head is pushed each block', async () => {
			const tick = vi.fn();
			watch(tick);

			// Out of step with the timer, as a chain is
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			for (let blocks = 1; blocks <= 3; blocks++) {
				chainHeadSeen(blockAt(nextHead()));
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
			chainHeadSeen(blockAt(nextHead()));
			aCall();
			expect(tick).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(12_500);
			expect(asks).toBe(1);
			expect(tick).toHaveBeenCalledTimes(1);
			chainHeadSeen(blockAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(2);
		});

		it('beats on the timer again once no head has been pushed for a block time', async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			chainHeadSeen(blockAt(nextHead()));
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
				chainHeadSeen(blockAt(nextHead()));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				expect(tick).not.toHaveBeenCalled();
			} finally {
				Reflect.deleteProperty(document, 'hidden');
			}
			document.dispatchEvent(new Event('visibilitychange'));
			expect(tick).toHaveBeenCalledTimes(1);

			chainHeadSeen(blockAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(2);
		});
	});
});
