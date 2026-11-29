import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { everyBlock } from '#lib/utils/reactive/blockClock.js';
import { Web3Query } from '#lib/utils/reactive/web3Query.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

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

	it('reads a store value polled once a block on the same beat', async () => {
		const tick = vi.fn();
		const value = vi.fn(async () => 1);
		const resource = new Web3Query<number>({
			key: ['blockClock test'],
			read: value,
			label: 'read test value'
		});
		watch(tick);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
		stops.push(resource.start(BLOCK_TIME_MS));
		expect(value).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS / 2);
		expect(tick).toHaveBeenCalledTimes(1);
		expect(value).toHaveBeenCalledTimes(2);
	});
});
