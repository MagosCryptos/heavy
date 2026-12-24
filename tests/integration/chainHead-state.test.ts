import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { blockAt } from '../mocks/blocks.js';

// What the state object gives the layer: the build's socket, three blocks of silence,
// and its label. How a subscription fails, retries and stops is the layer's
// (tests/unit/web3state/web3Subscription.svelte.test.ts).

interface Watch {
	url: string;
	onHead: (head: { number: bigint; hash: `0x${string}` }) => void;
	stop: Mock;
}
let watches: Watch[] = [];

vi.mock('#lib/internals/web3/index.js', () => ({
	watchHeads: (url: string, onHead: Watch['onHead']) => {
		const watch = { url, onHead, stop: vi.fn() };
		watches.push(watch);
		return watch.stop;
	}
}));

async function importChainHead() {
	const { chainHead } = await import('#lib/state/sources/chainHead.svelte.js');
	return chainHead;
}

describe('the chain head state object', () => {
	let logged: Mock;

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
		watches = [];
		logged = vi.spyOn(console, 'error').mockImplementation(() => {}) as unknown as Mock;
	});

	afterEach(() => {
		vi.doUnmock('#lib/internals/web3/env.js');
		localStorage.clear();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("shows each block the build's socket pushes, and nothing before the first", async () => {
		const chainHead = await importChainHead();
		const stop = chainHead.start();

		expect(watches.map((w) => w.url)).toEqual(['wss://ethereum-rpc.publicnode.com']);
		expect(chainHead.blockNumber).toBe(null);
		watches[0]!.onHead(blockAt(100n));
		expect(chainHead.blockNumber).toBe(100n);

		stop();
		expect(chainHead.blockNumber).toBe(null);
	});

	// The layer's beat is the chain's own while the socket pushes: everything
	// shown is read as the block lands
	it('has the web3state layer read on each block pushed', async () => {
		const chainHead = await importChainHead();
		const { everyBlock } = await import('#lib/web3state/index.js');
		const read = vi.fn();
		const stopReading = everyBlock(read);
		const stop = chainHead.start();

		watches[0]!.onHead(blockAt(100n));
		expect(read).toHaveBeenCalledTimes(1);
		watches[0]!.onHead(blockAt(101n));
		expect(read).toHaveBeenCalledTimes(2);

		stop();
		stopReading();
	});

	// The socket is the build's RPC's. Another provider's node can be seconds
	// behind it, and asked for each block as it was pushed it failed every read
	// with "header not found", while it would have answered at its own head
	it("shows the block and has nothing read at it while the reads go to a user's own RPC", async () => {
		localStorage.setItem('heavy:rpc-override', 'https://eth.drpc.org/');
		const chainHead = await importChainHead();
		const { everyBlock } = await import('#lib/web3state/index.js');
		const { floorOf } = await import('#lib/web3state/testing.svelte.js');
		const read = vi.fn();
		const stopReading = everyBlock(read);
		const stop = chainHead.start();

		watches[0]!.onHead(blockAt(100n));
		expect(chainHead.blockNumber).toBe(100n);
		expect(read).not.toHaveBeenCalled();
		expect(floorOf(1)).toBeNull();
		// The layer's own beat goes on: it asks that RPC for its head
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(read).toHaveBeenCalledTimes(1);

		stop();
		stopReading();
	});

	it('subscribes to nothing when the build has no socket', async () => {
		vi.doMock('#lib/internals/web3/env.js', () => ({ CHAIN_WS_URL: '' }));
		const chainHead = await importChainHead();
		const stop = chainHead.start();

		await vi.advanceTimersByTimeAsync(10 * BLOCK_TIME_MS);
		expect(watches).toEqual([]);
		expect(chainHead.blockNumber).toBe(null);

		stop();
	});

	it('gives up on a socket that has pushed nothing for three blocks, as following the chain head', async () => {
		const chainHead = await importChainHead();
		const stop = chainHead.start();
		watches[0]!.onHead(blockAt(100n));

		await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS - 1);
		expect(watches[0]!.stop).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(watches[0]!.stop).toHaveBeenCalledTimes(1);
		expect(chainHead.blockNumber).toBe(null);
		expect(logged.mock.calls[0]?.[0]).toBe('Failed to follow the chain head:');

		stop();
	});
});
