import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chainHeadSeen, everyBlock } from '#lib/web3state/index.js';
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
		vi.useRealTimers();
	});

	it('ticks everything on one beat, once a block', async () => {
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

	// Where the heads are pushed the beat is the chain's own: everything is
	// read as a block lands, and the timer stands by
	describe('where the head is pushed', () => {
		// Each test's heads are later than any pushed before it
		let head = 1_000n;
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

		it('beats on the timer again once no head has been pushed for a block time', async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			chainHeadSeen(blockAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(1);

			// The socket has gone quiet: the timer's next beat is half a block
			// after the head, and is none; the one after is
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
			expect(tick).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
		});

		it('does not beat for a head pushed while the tab is hidden', () => {
			const tick = vi.fn();
			watch(tick);
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
			try {
				chainHeadSeen(blockAt(nextHead()));
				expect(tick).not.toHaveBeenCalled();
			} finally {
				Reflect.deleteProperty(document, 'hidden');
			}

			chainHeadSeen(blockAt(nextHead()));
			expect(tick).toHaveBeenCalledTimes(1);
		});
	});
});
