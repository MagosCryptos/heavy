import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { chainHeadSeen, everyBlock, Web3Value } from '#lib/web3state/index.js';
import { blockTimeOf, config, configure } from '#lib/web3state/config.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';
import { headAt } from '../../mocks/blocks.js';
import { testClient } from '../../mocks/testClient.js';

// The layer holds no timing of the app's: each is passed in, and read as it is used
describe('what the app tells the web3state layer', () => {
	const asStarted = { ...config };
	let stops: (() => void)[] = [];
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		await tick();
		emptyCache();
		configure(asStarted);
		vi.useRealTimers();
	});

	function shown<T>(read: () => Promise<T>, options: { debounce?: boolean } = {}) {
		const input = $state({ typed: 1 });
		const value = new Web3Value({
			label: 'read test value',
			// A reader of its own, called with what is typed
			read: (_typed: number) => read(),
			of: () => [input.typed],
			// Read by nothing but the test: with no period, and after no transaction
			every: Infinity,
			invalidatedBy: [],
			...options
		});
		stops.push(show(() => value.current));
		return {
			value,
			type(next: number) {
				input.typed = next;
				flushSync();
			}
		};
	}

	// Told no block time, each chain's is its own, as its chain in the wagmi
	// config says it. Until 2026-12-25 the app told one number for every
	// chain, beside a config whose chains could each say theirs
	describe('the block time', () => {
		const listing = (...chains: { id: number; blockTime?: number }[]) =>
			({ chains, getClient: () => testClient }) as never;

		it('beats at the block time the chain the app reads says of itself', async () => {
			configure({ wagmi: listing({ id: 1, blockTime: 2_000 }) });
			const beat = vi.fn();
			stops.push(everyBlock(beat));

			await tick(1_999);
			expect(beat).not.toHaveBeenCalled();
			await tick(1);
			expect(beat).toHaveBeenCalledTimes(1);
		});

		// A value that names no period is read once a block: a block of the
		// chain the app reads, on the clock's beat
		const eachBlock = () => {
			const read = vi.fn(async (_of: number) => 1);
			const value = new Web3Value({ label: 'read test value', read, of: () => [1] });
			stops.push(show(() => value.current));
			return read;
		};

		it('reads a value that names no period once a block of the chain the app reads', async () => {
			configure({ wagmi: listing({ id: 1, blockTime: 2_000 }) });
			const read = eachBlock();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			await tick(2_000);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads it on the clock’s beat there, as a head is pushed, not on a timer of its own', async () => {
			configure({ wagmi: listing({ id: 1, blockTime: 2_000 }) });
			const read = eachBlock();
			await tick();

			chainHeadSeen(headAt(7n));
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is each chain’s own, and Ethereum’s for a chain that says none or is not listed', () => {
			configure({
				wagmi: listing({ id: 1, blockTime: 12_000 }, { id: 10, blockTime: 2_000 }, { id: 5 })
			});

			expect([1, 10, 5, 999].map(blockTimeOf)).toEqual([12_000, 2_000, 12_000, 12_000]);
		});

		it('is what the app told, for every chain, where it told one', () => {
			configure({
				wagmi: listing({ id: 1, blockTime: 12_000 }, { id: 10, blockTime: 2_000 }),
				blockTimeMs: 3_000
			});

			expect([1, 10, 999].map(blockTimeOf)).toEqual([3_000, 3_000, 3_000]);
		});

		it('is Ethereum’s before the layer is told a config', () => {
			configure({ wagmi: null });

			expect(blockTimeOf(1)).toBe(12_000);
		});
	});

	it('beats at the block time it is given', async () => {
		configure({ blockTimeMs: 2_000 });
		const beat = vi.fn();
		stops.push(everyBlock(beat));

		await tick(1_999);
		expect(beat).not.toHaveBeenCalled();
		await tick(1);
		expect(beat).toHaveBeenCalledTimes(1);
	});

	it('fails a read that has not settled in the time it is given', async () => {
		configure({ readTimeoutMs: 7_000, onError: () => {} });
		const { value } = shown(() => new Promise<bigint>(() => {}));

		await tick(6_999);
		expect(value.error).toBe(null);
		await tick(1);
		expect(value.error?.message).toBe('Failed to read test value: no answer in 7 s');
		// The platform's own for a time limit, as `AbortSignal.timeout()` makes it
		expect(value.error?.name).toBe('TimeoutError');
	});

	it('reads a failure again after the delay it is given, for each failure in a row', async () => {
		const delays: number[] = [];
		configure({
			onError: () => {},
			retryDelay: (failures) => {
				delays.push(failures);
				return failures * 1_000;
			}
		});
		const read = vi.fn().mockRejectedValue(new Error('down'));
		shown(read);
		await tick();
		expect(read).toHaveBeenCalledTimes(1);

		await tick(999);
		expect(read).toHaveBeenCalledTimes(1);
		await tick(1);
		expect(read).toHaveBeenCalledTimes(2);
		await tick(2_000);
		expect(read).toHaveBeenCalledTimes(3);
		expect(delays.slice(0, 2)).toEqual([1, 2]);
	});

	it('waits for typing to stop for as long as it is given', async () => {
		configure({ debounceMs: 50 });
		const read = vi.fn(async () => 1n);
		const { type } = shown(read, { debounce: true });
		await tick(50);
		expect(read).toHaveBeenCalledTimes(1);

		type(2);
		await tick(49);
		expect(read).toHaveBeenCalledTimes(1);
		await tick(1);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it('reports a failed read where it is told to, and not to the console', async () => {
		const reported = vi.fn();
		const toConsole = vi.spyOn(console, 'error').mockImplementation(() => {});
		configure({ onError: reported });
		const down = new Error('down');
		shown(() => Promise.reject(down));
		await tick();

		expect(reported).toHaveBeenCalledExactlyOnceWith('Failed to read test value:', down);
		expect(toConsole).not.toHaveBeenCalled();
		toConsole.mockRestore();
	});

	// The read was left without an end: loading for good, whoever waited for it
	// waiting still, and never read again
	it('fails a read like any other when the reporter it is given throws, and says both to the console', async () => {
		const toConsole = vi.spyOn(console, 'error').mockImplementation(() => {});
		const broken = new Error('the reporter is down');
		configure({
			onError: () => {
				throw broken;
			}
		});
		const down = new Error('down');
		const read = vi.fn().mockRejectedValue(down);
		const { value } = shown(read);
		const waited = expect(value.loadedValue()).rejects.toBe(down);
		await tick();
		await waited;

		expect(value.error).toBe(down);
		expect(value.loading).toBe(false);
		expect(toConsole.mock.calls).toEqual([
			['Failed to read test value:', down],
			[expect.any(String), broken]
		]);
		await tick(config.retryDelay(1));
		expect(read).toHaveBeenCalledTimes(2);
		toConsole.mockRestore();
	});

	it('reports to the console unless told otherwise', async () => {
		const toConsole = vi.spyOn(console, 'error').mockImplementation(() => {});
		const down = new Error('down');
		shown(() => Promise.reject(down));
		await tick();

		expect(toConsole).toHaveBeenCalledExactlyOnceWith('Failed to read test value:', down);
		toConsole.mockRestore();
	});
});
