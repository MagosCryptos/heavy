import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { everyBlock } from '#lib/web3state/index.js';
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
});
