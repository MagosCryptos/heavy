import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { everyBlock, driveBlockClock } from '#lib/utils/reactive/blockClock.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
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

	describe('reading the block number', () => {
		let block = 100n;
		const read = vi.fn(async () => block);
		let undo: () => void;

		beforeEach(() => {
			block = 100n;
			read.mockClear();
			undo = driveBlockClock(read);
		});

		afterEach(() => undo());

		it('ticks nothing on a beat that finds no new block', async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(read).toHaveBeenCalledTimes(2);
			expect(tick).toHaveBeenCalledTimes(1);

			block = 101n;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
		});

		// The reads' own failures are what say the RPC is down
		it('ticks anyway when the block number cannot be read', async () => {
			const tick = vi.fn();
			watch(tick);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			read.mockRejectedValueOnce(new Error('rpc down'));

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(tick).toHaveBeenCalledTimes(2);
		});

		it('reads a store value polled once a block only on a new block', async () => {
			const value = vi.fn(async () => 1);
			const resource = new CachedResource<number>({
				key: ['blockClock test'],
				read: value,
				label: 'read test value',
				fallbackMessage: 'Failed to read test value'
			});
			stops.push(resource.start(BLOCK_TIME_MS));
			expect(value).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(value).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(value).toHaveBeenCalledTimes(2);
			block = 101n;
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(value).toHaveBeenCalledTimes(3);
		});
	});
});
