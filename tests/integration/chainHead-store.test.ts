import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { BLOCK_TIME_MS, retryDelay } from '#lib/utils/timing.js';

// One per subscription the store makes: the callbacks it gave, and its stop
interface Watch {
	url: string;
	onHead: (blockNumber: bigint) => void;
	onError: (error: Error) => void;
	stop: Mock;
}
let watches: Watch[] = [];
// Set to fail the next subscription as it starts, before watchHeads returns
let failAtStart = false;

vi.mock('#lib/internals/web3/index.js', () => ({
	watchHeads: (url: string, onHead: Watch['onHead'], onError: Watch['onError']) => {
		const watch = { url, onHead, onError, stop: vi.fn() };
		watches.push(watch);
		if (failAtStart) {
			failAtStart = false;
			onError(new Error('refused'));
		}
		return watch.stop;
	}
}));

async function importStore() {
	const { chainHead } = await import('#lib/stores/sources/chainHead.svelte.js');
	return chainHead;
}

describe('the chain head store', () => {
	let logged: Mock;

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
		watches = [];
		failAtStart = false;
		logged = vi.spyOn(console, 'error').mockImplementation(() => {}) as unknown as Mock;
	});

	afterEach(() => {
		vi.doUnmock('#lib/internals/web3/env.js');
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('shows each block as the socket pushes it, and nothing before the first', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();

		expect(watches.map((w) => w.url)).toEqual(['wss://ethereum-rpc.publicnode.com']);
		expect(chainHead.blockNumber).toBe(null);
		watches[0]!.onHead(100n);
		expect(chainHead.blockNumber).toBe(100n);
		watches[0]!.onHead(101n);
		expect(chainHead.blockNumber).toBe(101n);

		stop();
	});

	it('subscribes to nothing when the build has no socket', async () => {
		vi.doMock('#lib/internals/web3/env.js', () => ({ CHAIN_WS_URL: '' }));
		const chainHead = await importStore();
		const stop = chainHead.start();

		await vi.advanceTimersByTimeAsync(10 * BLOCK_TIME_MS);
		expect(watches).toEqual([]);
		expect(chainHead.blockNumber).toBe(null);

		stop();
	});

	it('hides the number when the socket fails, and subscribes again, later each time', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();
		watches[0]!.onHead(100n);

		watches[0]!.onError(new Error('closed'));
		expect(chainHead.blockNumber).toBe(null);
		expect(watches[0]!.stop).toHaveBeenCalledTimes(1);
		expect(logged).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(retryDelay(1) - 1);
		expect(watches).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(watches).toHaveLength(2);

		// The second failure in a row isn't logged, and waits longer
		watches[1]!.onError(new Error('closed'));
		expect(logged).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(retryDelay(2) - 1);
		expect(watches).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(watches).toHaveLength(3);

		// A block ends the run: the next failure is a first again
		watches[2]!.onHead(200n);
		expect(chainHead.blockNumber).toBe(200n);
		watches[2]!.onError(new Error('closed'));
		expect(logged).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(watches).toHaveLength(4);

		stop();
	});

	it('gives up on a socket that has pushed nothing for three blocks', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();
		watches[0]!.onHead(100n);

		await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS - 1);
		expect(watches[0]!.stop).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(watches[0]!.stop).toHaveBeenCalledTimes(1);
		expect(chainHead.blockNumber).toBe(null);
		expect(String(logged.mock.calls[0]?.[1])).toContain('no new block');

		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(watches).toHaveLength(2);

		stop();
	});

	it('keeps a socket that pushes a block each block', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();

		for (let block = 1n; block <= 10n; block++) {
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			watches[0]!.onHead(block);
		}
		expect(watches).toHaveLength(1);
		expect(watches[0]!.stop).not.toHaveBeenCalled();
		expect(chainHead.blockNumber).toBe(10n);

		stop();
	});

	it('takes nothing from a subscription it has given up on', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();
		watches[0]!.onError(new Error('closed'));

		watches[0]!.onHead(999n);
		watches[0]!.onError(new Error('closed again'));
		expect(chainHead.blockNumber).toBe(null);
		expect(logged).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(watches).toHaveLength(2);

		stop();
	});

	it('stops a subscription that failed as it started, and subscribes again', async () => {
		failAtStart = true;
		const chainHead = await importStore();
		const stop = chainHead.start();

		expect(watches[0]!.stop).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(watches).toHaveLength(2);
		watches[1]!.onHead(5n);
		expect(chainHead.blockNumber).toBe(5n);

		stop();
	});

	it('closes the socket when stopped, hides the number, and subscribes no more', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();
		watches[0]!.onHead(100n);

		stop();
		expect(watches[0]!.stop).toHaveBeenCalledTimes(1);
		expect(chainHead.blockNumber).toBe(null);
		await vi.advanceTimersByTimeAsync(10 * BLOCK_TIME_MS);
		expect(watches).toHaveLength(1);
	});

	it('drops the retry a failure set when stopped', async () => {
		const chainHead = await importStore();
		const stop = chainHead.start();
		watches[0]!.onError(new Error('closed'));

		stop();
		await vi.advanceTimersByTimeAsync(retryDelay(1));
		expect(watches).toHaveLength(1);
	});
});
