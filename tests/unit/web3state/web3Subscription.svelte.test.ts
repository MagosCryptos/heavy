import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { Web3Subscription } from '#lib/web3state/index.js';
import { blockTimeOf, config } from '#lib/web3state/config.js';

// The timings the layer was told (tests/setup.ts)
const BLOCK_TIME_MS = blockTimeOf(1);
const { retryDelay } = config;

/**
 * A value its source pushes: hidden while the subscription is down, opened
 * again at `retryDelay`, and given up on when silent too long.
 */

// One per opening: the callbacks it was given, and its close
interface Opening {
	push: (value: number) => void;
	fail: (error: Error) => void;
	close: Mock;
}

const SILENCE_MS = 3 * BLOCK_TIME_MS;

describe('Web3Subscription', () => {
	let openings: Opening[];
	// Set to fail the next opening as it opens, before `open` returns
	let failAtOpen: boolean;
	let logged: Mock;

	function create() {
		return new Web3Subscription<number>({
			label: 'follow the test value',
			silenceMs: SILENCE_MS,
			open: (push, fail) => {
				const opening = { push, fail, close: vi.fn() };
				openings.push(opening);
				if (failAtOpen) {
					failAtOpen = false;
					fail(new Error('refused'));
				}
				return opening.close;
			}
		});
	}

	beforeEach(() => {
		vi.useFakeTimers();
		openings = [];
		failAtOpen = false;
		logged = vi.spyOn(console, 'error').mockImplementation(() => {}) as unknown as Mock;
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('shows each value as it is pushed, and nothing before the first', () => {
		const subscription = create();
		const stop = subscription.start();

		expect(openings).toHaveLength(1);
		expect(subscription.current).toBe(null);
		openings[0]!.push(100);
		expect(subscription.current).toBe(100);
		openings[0]!.push(101);
		expect(subscription.current).toBe(101);

		stop();
	});

	it('hides the value when it fails, and opens again, later each time', async () => {
		const subscription = create();
		const stop = subscription.start();
		openings[0]!.push(100);

		openings[0]!.fail(new Error('closed'));
		expect(subscription.current).toBe(null);
		expect(openings[0]!.close).toHaveBeenCalledTimes(1);
		expect(logged).toHaveBeenCalledTimes(1);
		expect(logged.mock.calls[0]?.[0]).toBe('Failed to follow the test value:');

		await vi.advanceTimersByTimeAsync(retryDelay(1) - 1);
		expect(openings).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(openings).toHaveLength(2);

		// The second failure in a row isn't logged, and waits longer
		openings[1]!.fail(new Error('closed'));
		expect(logged).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(retryDelay(2) - 1);
		expect(openings).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(openings).toHaveLength(3);

		// A value ends the run: the next failure is a first again
		openings[2]!.push(200);
		expect(subscription.current).toBe(200);
		openings[2]!.fail(new Error('closed'));
		expect(logged).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(openings).toHaveLength(4);

		stop();
	});

	it('gives up on one that has pushed nothing for silenceMs, checked on the block beat', async () => {
		const subscription = create();
		const stop = subscription.start();
		openings[0]!.push(100);

		await vi.advanceTimersByTimeAsync(SILENCE_MS - 1);
		expect(openings[0]!.close).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(openings[0]!.close).toHaveBeenCalledTimes(1);
		expect(subscription.current).toBe(null);
		expect(String(logged.mock.calls[0]?.[1])).toContain('nothing pushed');

		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(openings).toHaveLength(2);

		stop();
	});

	// The third retry waits longer than the silence. One that is down is
	// silent, which is no failure of its own: taken for one, it set another
	// retry beside the first, and each went on opening sockets
	it('has not failed again while it waits longer than silenceMs to be opened', async () => {
		const subscription = create();
		const stop = subscription.start();
		for (const failures of [1, 2, 3]) {
			openings.at(-1)!.fail(new Error('closed'));
			await vi.advanceTimersByTimeAsync(retryDelay(failures));
			expect(openings).toHaveLength(failures + 1);
		}
		expect(retryDelay(3)).toBeGreaterThan(SILENCE_MS);

		for (let value = 1; value <= 10; value++) {
			openings[3]!.push(value);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		}
		expect(openings).toHaveLength(4);
		expect(subscription.current).toBe(10);

		stop();
	});

	it('keeps one that pushes within each silence', async () => {
		const subscription = create();
		const stop = subscription.start();

		for (let value = 1; value <= 10; value++) {
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			openings[0]!.push(value);
		}
		expect(openings).toHaveLength(1);
		expect(openings[0]!.close).not.toHaveBeenCalled();
		expect(subscription.current).toBe(10);

		stop();
	});

	it('takes nothing from an opening it has given up on', async () => {
		const subscription = create();
		const stop = subscription.start();
		openings[0]!.fail(new Error('closed'));

		openings[0]!.push(999);
		openings[0]!.fail(new Error('closed again'));
		expect(subscription.current).toBe(null);
		expect(logged).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(openings).toHaveLength(2);
		// Its late failure set no second retry
		await vi.advanceTimersByTimeAsync(retryDelay(2));
		expect(openings).toHaveLength(2);

		stop();
	});

	it('closes an opening that failed as it opened, and opens again', async () => {
		failAtOpen = true;
		const subscription = create();
		const stop = subscription.start();

		expect(openings[0]!.close).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(openings).toHaveLength(2);
		openings[1]!.push(5);
		expect(subscription.current).toBe(5);

		stop();
	});

	// Its source's own close: a socket already gone can throw at it
	describe('whose close throws', () => {
		const gone = new Error('already closed');

		it('has failed like any other, and is opened again', async () => {
			const subscription = create();
			const stop = subscription.start();
			openings[0]!.push(100);
			openings[0]!.close.mockImplementation(() => {
				throw gone;
			});

			openings[0]!.fail(new Error('closed'));
			expect(subscription.current).toBe(null);
			expect(logged.mock.calls.map(([, error]) => (error as Error).message)).toEqual([
				'already closed',
				'closed'
			]);
			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(openings).toHaveLength(2);

			stop();
		});

		it('is stopped all the same', async () => {
			const subscription = create();
			const stop = subscription.start();
			openings[0]!.push(100);
			openings[0]!.close.mockImplementation(() => {
				throw gone;
			});

			stop();
			expect(subscription.current).toBe(null);
			await vi.advanceTimersByTimeAsync(10 * BLOCK_TIME_MS);
			expect(openings).toHaveLength(1);
		});

		it('is opened again after it failed as it opened', async () => {
			let opens = 0;
			const subscription = new Web3Subscription<number>({
				label: 'follow the test value',
				silenceMs: SILENCE_MS,
				open: (push, fail) => {
					if (++opens === 1) fail(new Error('refused'));
					else push(7);
					return () => {
						throw gone;
					};
				}
			});

			const stop = subscription.start();
			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(subscription.current).toBe(7);
			stop();
		});
	});

	it('closes when stopped, hides the value, and opens no more', async () => {
		const subscription = create();
		const stop = subscription.start();
		openings[0]!.push(100);

		stop();
		expect(openings[0]!.close).toHaveBeenCalledTimes(1);
		expect(subscription.current).toBe(null);
		await vi.advanceTimersByTimeAsync(10 * BLOCK_TIME_MS);
		expect(openings).toHaveLength(1);
	});

	it('has failed like any other when its open throws: reported once, and opened again later', async () => {
		let opens = 0;
		const subscription = new Web3Subscription<number>({
			label: 'follow the test value',
			silenceMs: SILENCE_MS,
			open: (push) => {
				if (++opens === 1) throw new Error('bad socket');
				push(7);
				return () => {};
			}
		});

		const stop = subscription.start();
		expect(subscription.current).toBe(null);
		expect(logged).toHaveBeenCalledTimes(1);
		expect(logged.mock.calls[0]![0]).toBe('Failed to follow the test value:');

		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(opens).toBe(2);
		expect(subscription.current).toBe(7);
		stop();
	});

	it('reports what an opening threw that is no Error as the cause of its failure', () => {
		const thrown = { code: 1006 };
		const subscription = new Web3Subscription<number>({
			label: 'follow the test value',
			silenceMs: SILENCE_MS,
			open: () => {
				throw thrown;
			}
		});

		const stop = subscription.start();

		expect((logged.mock.calls[0]![1] as Error).cause).toBe(thrown);
		stop();
	});

	it('is one subscription when started again while it is up, until the last stop', () => {
		const subscription = create();
		const stopFirst = subscription.start();
		const stopSecond = subscription.start();
		expect(openings).toHaveLength(1);
		openings[0]!.push(100);

		stopFirst();
		// Called twice, a stop ends its own start only
		stopFirst();
		expect(openings[0]!.close).not.toHaveBeenCalled();
		expect(subscription.current).toBe(100);

		stopSecond();
		expect(openings[0]!.close).toHaveBeenCalledTimes(1);
		expect(subscription.current).toBe(null);
	});

	it('fails for the first time again once stopped and started', async () => {
		const subscription = create();
		const stop = subscription.start();
		openings[0]!.fail(new Error('closed'));
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		openings[1]!.fail(new Error('closed'));
		stop();

		const stopAgain = subscription.start();
		openings[2]!.fail(new Error('closed after the start'));
		expect(logged.mock.calls.map(([, error]) => (error as Error).message)).toEqual([
			'closed',
			'closed after the start'
		]);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(openings).toHaveLength(4);

		stopAgain();
	});

	it('drops the retry a failure set when stopped', async () => {
		const subscription = create();
		const stop = subscription.start();
		openings[0]!.fail(new Error('closed'));

		stop();
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(openings).toHaveLength(1);
	});
});
