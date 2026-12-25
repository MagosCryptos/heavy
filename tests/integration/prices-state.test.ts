import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { headByTheClock } from '../mocks/blocks.js';
import { settled } from '../mocks/settled.js';

// Mock wagmi: simulateContract carries the primary fetchPrice path,
// readContract the lastGoodPrice fallback
const mockReadContract = vi.fn();
const mockSimulateContract = vi.fn();

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	// A block each block time: what is read once a block is read again for a new one
	getBlock: () => headByTheClock(),
	readContract: (...args: unknown[]) => mockReadContract(...args),
	simulateContract: (...args: unknown[]) => mockSimulateContract(...args)
}));

// Mock web3 module
vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		abi: [],
		address: `0x${branchId}${contractName}` as `0x${string}`
	})),
	BRANCHES: [
		{ id: 0, symbol: 'ETH', name: 'Wrapped ETH' },
		{ id: 1, symbol: 'WSTETH', name: 'Wrapped stETH' },
		{ id: 2, symbol: 'RETH', name: 'Rocket Pool ETH' }
	]
}));

// Sample prices in 18 decimal format
const ETH_PRICE = 3500n * 10n ** 18n; // $3500
const WSTETH_PRICE = 4000n * 10n ** 18n; // $4000
const RETH_PRICE = 3800n * 10n ** 18n; // $3800

// fetchPrice returns (price, newOracleFailureDetected)
function simResult(price: bigint) {
	return { result: [price, false] };
}

/** What a branch's fetchPrice simulation does: a price, a price with a detected oracle failure, or a revert */
type Simulated = bigint | { failed: bigint } | Error;

/**
 * Answers each branch's fetchPrice simulation by its PriceFeed's address
 * (`0x1PriceFeed`): every read reads all three branches
 */
function simulate(eth: Simulated, wsteth: Simulated = WSTETH_PRICE, reth: Simulated = RETH_PRICE) {
	const answers = [eth, wsteth, reth];
	mockSimulateContract.mockImplementation(async (_config, { address }: { address: string }) => {
		const answer = answers[Number(address[2])];
		if (answer === undefined) throw new Error(`unexpected simulation at ${address}`);
		if (answer instanceof Error) throw answer;
		return typeof answer === 'bigint' ? simResult(answer) : { result: [answer.failed, true] };
	});
}

/**
 * What a branch's feed answers when it is read rather than simulated: the
 * source it goes by (its own oracle, unless said otherwise) and the last price
 * it recorded
 */
function answerReads({
	sources = [0, 0, 0],
	lastGood = new Error('lastGoodPrice failed')
}: { sources?: (number | Error)[]; lastGood?: bigint | Error } = {}) {
	mockReadContract.mockImplementation(
		async (_config, { address, functionName }: { address: string; functionName: string }) => {
			const answer = functionName === 'priceSource' ? sources[Number(address[2])] : lastGood;
			if (answer instanceof Error) throw answer;
			return answer;
		}
	);
}

/** The calls a mock got for one branch's PriceFeed */
function callsAt(mock: typeof mockSimulateContract, branchId: number) {
	return mock.mock.calls.filter(([, { address }]) => address === `0x${branchId}PriceFeed`);
}

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** Shows them as a page does, until the stop it returns: showing them is what reads them */
async function shown(stateObject: { readonly prices: unknown }) {
	const { show } = await import('#lib/web3state/testing.svelte.js');
	const stop = show(() => stateObject.prices);
	// Its calls go out once the head they are made at is known
	await settled();
	return stop;
}

/** A page shows them from now on, as a banner does on every page, and their first read lands */
async function watch(stateObject: { readonly prices: unknown }) {
	stops.push(await shown(stateObject));
	await settled();
}

/** Lets the next block's read land */
async function nextBlock() {
	await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
}

describe('prices', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
		answerReads();
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with undefined prices', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			expect(prices.prices.ETH).toBeUndefined();
			expect(prices.prices.WSTETH).toBeUndefined();
			expect(prices.prices.RETH).toBeUndefined();
		});

		it('starts with correct loading/error state', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			expect(prices.loading).toBe(false);
			expect(prices.error).toBe(null);
		});

		it('formattedPrices are undefined initially', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			expect(prices.formattedPrices.ETH).toBeUndefined();
			expect(prices.formattedPrices.WSTETH).toBeUndefined();
			expect(prices.formattedPrices.RETH).toBeUndefined();
		});
	});

	describe('reading a price', () => {
		it('simulates PriceFeed.fetchPrice with the zero address', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE);

			await watch(prices);

			expect(mockSimulateContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'fetchPrice',
					// zero address lets the simulation run without a connected wallet
					account: '0x0000000000000000000000000000000000000000'
				})
			);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(mockReadContract).not.toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'lastGoodPrice' })
			);
		});

		it('falls back to lastGoodPrice when the fetchPrice simulation fails', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(new Error('RPC rejected simulation'));
			answerReads({ lastGood: ETH_PRICE });

			await watch(prices);

			expect(callsAt(mockSimulateContract, 0)).toHaveLength(1);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'lastGoodPrice'
				})
			);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
		});

		// A fallback price looked the same as a fresh one
		it('flags a lastGoodPrice fallback as stale until a fresh price comes', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(new Error('RPC rejected simulation'));
			answerReads({ lastGood: ETH_PRICE });
			await watch(prices);
			// Stale, not failed: the fallback is a price
			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(prices.error).toBeNull();
			expect(prices.isStale('ETH')).toBe(true);

			simulate(ETH_PRICE);
			await nextBlock();
			expect(prices.isStale('ETH')).toBe(false);
		});

		// A branch's oracle failing makes fetchPrice shut the branch down and
		// return (lastGoodPrice, true). The simulation can't persist the
		// shutdown, so until a transaction that accepts the flag lands the
		// branch isn't shut down, the price is a frozen one, and every
		// BorrowerOperations write that fetches it reverts NewOracleFailureDetected
		it('flags a detected oracle failure, and treats its price as stale', async () => {
			simulate({ failed: ETH_PRICE });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			await watch(prices);

			expect(prices.isStale('ETH')).toBe(true);
			expect(prices.getPrice('ETH')).toBe(3500);
			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
		});

		// Only a simulation finds a new failure: with none, the last one stands
		it('keeps the flag while the price can only be read from storage', async () => {
			simulate({ failed: ETH_PRICE });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			await watch(prices);

			simulate(new Error('RPC rejected simulation'));
			answerReads({ lastGood: ETH_PRICE });
			await nextBlock();

			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
		});

		it('clears the flag once the oracle answers again', async () => {
			simulate({ failed: ETH_PRICE });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			await watch(prices);

			simulate(ETH_PRICE);
			await nextBlock();

			expect(prices.isStale('ETH')).toBe(false);
			expect(prices.symbolsWithOracleFailure).toEqual([]);
		});

		// Once the branch has shut down for it, the feed answers its fallback
		// for good and flags nothing (WETHPriceFeed.fetchPrice returns
		// (lastGoodPrice, false)): ETH's was valued at it as at a live price
		it.each([
			['the last price it recorded', 2],
			['ETH’s price at the token’s rate', 1]
		])('knows an oracle that failed before by its feed going by %s', async (_, source) => {
			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);
			answerReads({ sources: [0, source, 0] });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			await watch(prices);

			expect(prices.getPrice('WSTETH')).toBe(4000);
			expect(prices.oracleFailed('WSTETH')).toBe(true);
			expect(prices.isStale('WSTETH')).toBe(true);
			expect(prices.oracleFailed('ETH')).toBe(false);
			expect(prices.isStale('ETH')).toBe(false);
			expect(prices.symbolsWithOracleFailure).toEqual(['WSTETH']);
		});

		it('still knows it when the price is read from storage, and while a read of the source fails', async () => {
			simulate(new Error('RPC rejected simulation'));
			answerReads({ sources: [2, 0, 0], lastGood: ETH_PRICE });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			await watch(prices);
			expect(prices.oracleFailed('ETH')).toBe(true);

			simulate(ETH_PRICE);
			answerReads({ sources: [new Error('rpc down'), 0, 0] });
			await nextBlock();
			expect(prices.oracleFailed('ETH')).toBe(true);
			expect(prices.isStale('ETH')).toBe(true);
		});

		// Sepolia's test feeds have no such getter
		it('takes a feed that says nothing of its source to go by its oracle', async () => {
			simulate(ETH_PRICE);
			answerReads({ sources: [new Error('priceSource reverted'), 0, 0] });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			await watch(prices);

			expect(prices.oracleFailed('ETH')).toBe(false);
			expect(prices.isStale('ETH')).toBe(false);
		});

		it('does not call a branch failed when its price could not be read at all', async () => {
			mockSimulateContract.mockRejectedValue(new Error('simulation failed'));
			mockReadContract.mockRejectedValue(new Error('rpc down'));
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			await watch(prices);

			expect(prices.symbolsWithOracleFailure).toEqual([]);
		});

		it('does not fail the prices for a detected oracle failure, which is a price', async () => {
			simulate({ failed: ETH_PRICE });
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			await watch(prices);

			expect(prices.error).toBe(null);
			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
			// A stale price isn't "every price was fresh"
		});

		it('keeps existing price when both methods fail', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// Set initial price
			simulate(ETH_PRICE);
			await watch(prices);
			expect(prices.prices.ETH).toBe(ETH_PRICE);

			// Both calls fail
			simulate(new Error('Simulation reverted'));

			await nextBlock();

			// Price should remain unchanged
			expect(prices.prices.ETH).toBe(ETH_PRICE);
		});

		it('fetches WSTETH price correctly', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE);

			await watch(prices);

			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE);
		});

		it('fetches RETH price correctly', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);

			await watch(prices);

			expect(prices.prices.RETH).toBe(RETH_PRICE);
		});
	});

	describe('reading every price', () => {
		it('fetches prices for all 3 branches in parallel', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);

			await watch(prices);

			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE);
			expect(prices.prices.RETH).toBe(RETH_PRICE);
		});

		it('sets loading state during fetch', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockSimulateContract.mockReturnValueOnce(firstPromise);
			mockSimulateContract.mockResolvedValue(simResult(WSTETH_PRICE));

			stops.push(await shown(prices));
			expect(prices.loading).toBe(true);

			resolveFirst!(simResult(ETH_PRICE));
			await settled();

			expect(prices.loading).toBe(false);
		});

		it('clears error on successful fetch', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// A branch with neither a price nor a fallback is an error
			simulate(new Error('Simulation reverted'));
			await watch(prices);
			expect(prices.error).not.toBe(null);

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));
			await nextBlock();

			expect(prices.error).toBe(null);
		});

		it('handles partial failures gracefully', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// Mock based on branch address - all 3 branches simulated in parallel
			mockSimulateContract.mockImplementation((_config, { address }) => {
				// ETH branch (address contains '0')
				if (address?.includes('0PriceFeed')) {
					return Promise.resolve(simResult(ETH_PRICE));
				}
				// WSTETH branch (address contains '1') - fails
				if (address?.includes('1PriceFeed')) {
					return Promise.reject(new Error('Failed'));
				}
				// RETH branch (address contains '2')
				if (address?.includes('2PriceFeed')) {
					return Promise.resolve(simResult(RETH_PRICE));
				}
				return Promise.resolve(simResult(0n));
			});
			// The failing branch's lastGoodPrice fallback also fails
			mockReadContract.mockRejectedValue(new Error('Fallback failed'));

			await watch(prices);

			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(prices.prices.WSTETH).toBeUndefined(); // Failed
			expect(prices.prices.RETH).toBe(RETH_PRICE);
			expect(prices.loading).toBe(false);
			// A branch with neither a price nor a fallback is an error, whatever the others did
			expect(prices.error?.message).toBe('Failed to fetch one or more prices');
		});
	});

	// The safety status waits on it in every read: a price is read once
	describe('loadedPrices', () => {
		it('reads the prices not read yet, once for whoever asks within the block', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);
			const loaded = { ETH: ETH_PRICE, WSTETH: WSTETH_PRICE, RETH: RETH_PRICE };

			expect(await prices.loadedPrices()).toEqual(loaded);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			expect(await prices.loadedPrices()).toEqual(loaded);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});

		it('hands back the prices the state object holds, and reads nothing for them', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);
			await watch(prices);
			stops.splice(0).forEach((stop) => stop());
			await settled();
			// The chain has moved on, with nothing showing the prices
			await aBlockLater();
			simulate(ETH_PRICE + 1n);
			mockSimulateContract.mockClear();

			expect((await prices.loadedPrices()).ETH).toBe(ETH_PRICE);
			expect(mockSimulateContract).not.toHaveBeenCalled();
		});
	});

	describe('derived: formattedPrices', () => {
		it('converts 18-decimal bigint to number', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE);

			await watch(prices);

			expect(prices.formattedPrices.ETH).toBe(3500);
		});

		it('handles decimal precision correctly', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// Price with decimals: $3500.50
			const priceWithDecimals = 3500_500000000000000000n;
			simulate(priceWithDecimals);

			await watch(prices);

			expect(prices.formattedPrices.ETH).toBeCloseTo(3500.5, 5);
		});

		it('returns undefined for unfetched prices', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			expect(prices.formattedPrices.WSTETH).toBeUndefined();
		});
	});

	describe('getPrice', () => {
		it('returns formatted price for symbol', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE);

			await watch(prices);

			expect(prices.getPrice('WSTETH')).toBe(4000);
		});

		it('returns undefined for unfetched symbol', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			expect(prices.getPrice('RETH')).toBeUndefined();
		});
	});

	describe('getRawPrice', () => {
		it('returns raw bigint price for symbol', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);

			await watch(prices);

			expect(prices.getRawPrice('RETH')).toBe(RETH_PRICE);
		});

		it('returns undefined for unfetched symbol', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			expect(prices.getRawPrice('ETH')).toBeUndefined();
		});
	});

	describe('while a page shows them', () => {
		it('fetches prices immediately on start', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			stops.push(await shown(prices));

			// Reads every price at once (3 branches = 3 simulations)
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});

		// Every open tab polled in the background for pages nobody was viewing
		it('skips refreshes while the tab is hidden', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));
			let visibility: DocumentVisibilityState = 'hidden';
			// Both, as a browser has them
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				get: () => visibility
			});
			Object.defineProperty(document, 'hidden', {
				configurable: true,
				get: () => visibility === 'hidden'
			});
			try {
				const stop = await shown(prices);
				await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
				expect(mockSimulateContract).toHaveBeenCalledTimes(3);

				visibility = 'visible';
				document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
				await vi.advanceTimersByTimeAsync(0);
				expect(mockSimulateContract).toHaveBeenCalledTimes(6);
				stop();
			} finally {
				Reflect.deleteProperty(document, 'visibilityState');
				Reflect.deleteProperty(document, 'hidden');
			}
		});

		// Every form's risk is figured from them; they were read every 30 s,
		// which is no number of blocks
		it('reads the prices again once a block, and not before', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			stops.push(await shown(prices));
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockSimulateContract).toHaveBeenCalledTimes(6);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(mockSimulateContract).toHaveBeenCalledTimes(9);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			const cleanup = await shown(prices);

			// Initial fetch
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			// Cleanup
			cleanup();

			// Advance time
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			// Should NOT have fetched again
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});
	});

	describe('edge cases', () => {
		it('handles zero price correctly', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			simulate(0n);

			await watch(prices);

			expect(prices.prices.ETH).toBe(0n);
			expect(prices.formattedPrices.ETH).toBe(0);
		});

		it('handles very large prices correctly', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// Very high price: $100,000
			const highPrice = 100_000n * 10n ** 18n;
			simulate(highPrice);

			await watch(prices);

			expect(prices.prices.ETH).toBe(highPrice);
			// Use toBeCloseTo for floating point comparison
			expect(prices.formattedPrices.ETH).toBeCloseTo(100000, 0);
		});

		it('handles very small prices correctly', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// Very small price: $0.001
			const smallPrice = 1n * 10n ** 15n; // 0.001 * 10^18
			simulate(smallPrice);

			await watch(prices);

			expect(prices.prices.ETH).toBe(smallPrice);
			expect(prices.formattedPrices.ETH).toBeCloseTo(0.001, 6);
		});

		it('updates prices correctly on subsequent fetches', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// First fetch
			simulate(ETH_PRICE);
			await watch(prices);
			expect(prices.prices.ETH).toBe(ETH_PRICE);

			// The next block's, with a new price
			const newPrice = 4000n * 10n ** 18n;
			simulate(newPrice);
			await nextBlock();

			expect(prices.prices.ETH).toBe(newPrice);
			expect(prices.formattedPrices.ETH).toBe(4000);
		});

		// Each branch's read lands as it does
		it('preserves other prices when updating one', async () => {
			const { prices } = await import('#lib/state/protocol/prices.svelte.js');

			// Fetch all
			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);
			await watch(prices);

			// The next block's: only ETH's read has landed
			const newEthPrice = 4000n * 10n ** 18n;
			mockSimulateContract.mockImplementation((_config, { address }: { address: string }) =>
				address === '0x0PriceFeed' ? Promise.resolve(simResult(newEthPrice)) : new Promise(() => {})
			);
			await nextBlock();

			expect(prices.prices.ETH).toBe(newEthPrice);
			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE); // Unchanged
			expect(prices.prices.RETH).toBe(RETH_PRICE); // Unchanged
		});
	});
});
