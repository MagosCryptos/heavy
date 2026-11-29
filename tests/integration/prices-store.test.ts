import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

// Mock wagmi: simulateContract carries the primary fetchPrice path,
// readContract the lastGoodPrice fallback
const mockReadContract = vi.fn();
const mockSimulateContract = vi.fn();

vi.mock('@wagmi/core', () => ({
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

/** The calls a mock got for one branch's PriceFeed */
function callsAt(mock: typeof mockSimulateContract, branchId: number) {
	return mock.mock.calls.filter(([, { address }]) => address === `0x${branchId}PriceFeed`);
}

// The stops of what a test kept fresh, ended after it
const stops: (() => void)[] = [];

/** Keeps the prices fresh, as the root layout does, and lets their first read land */
async function keepFresh(store: { keepFresh(): () => void }) {
	stops.push(store.keepFresh());
	await settled();
}

/** Lets the next block's read land */
async function nextBlock() {
	await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
}

describe('PricesStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		// Each test loads its own store and query client, which listens for the
		// tab becoming visible while it is mounted: left mounted, it would read
		// again in a later test
		const { queryClient } = await import('#lib/query/cache.js');
		queryClient.unmount();
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with undefined prices', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			expect(prices.prices.ETH).toBeUndefined();
			expect(prices.prices.WSTETH).toBeUndefined();
			expect(prices.prices.RETH).toBeUndefined();
		});

		it('starts with correct loading/error state', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			expect(prices.loading).toBe(false);
			expect(prices.error).toBe(null);
			expect(prices.lastUpdated).toBe(null);
		});

		it('formattedPrices are undefined initially', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			expect(prices.formattedPrices.ETH).toBeUndefined();
			expect(prices.formattedPrices.WSTETH).toBeUndefined();
			expect(prices.formattedPrices.RETH).toBeUndefined();
		});
	});

	describe('reading a price', () => {
		it('simulates PriceFeed.fetchPrice with the zero address', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE);

			await keepFresh(prices);

			expect(mockSimulateContract).toHaveBeenCalledWith(
				{},
				expect.objectContaining({
					functionName: 'fetchPrice',
					// zero address lets the simulation run without a connected wallet
					account: '0x0000000000000000000000000000000000000000'
				})
			);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(mockReadContract).not.toHaveBeenCalled();
		});

		it('falls back to lastGoodPrice when the fetchPrice simulation fails', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(new Error('RPC rejected simulation'));
			mockReadContract.mockResolvedValueOnce(ETH_PRICE);

			await keepFresh(prices);

			expect(callsAt(mockSimulateContract, 0)).toHaveLength(1);
			expect(mockReadContract).toHaveBeenCalledWith(
				{},
				expect.objectContaining({
					functionName: 'lastGoodPrice'
				})
			);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
		});

		// A fallback price looked the same as a fresh one
		it('flags a lastGoodPrice fallback as stale until a fresh price comes', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(new Error('RPC rejected simulation'));
			mockReadContract.mockResolvedValueOnce(ETH_PRICE);
			await keepFresh(prices);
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
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			await keepFresh(prices);

			expect(prices.isStale('ETH')).toBe(true);
			expect(prices.getPrice('ETH')).toBe(3500);
			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
		});

		it('clears the flag once the oracle answers again', async () => {
			simulate({ failed: ETH_PRICE });
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');
			await keepFresh(prices);

			simulate(ETH_PRICE);
			await nextBlock();

			expect(prices.isStale('ETH')).toBe(false);
			expect(prices.symbolsWithOracleFailure).toEqual([]);
		});

		it('does not call a branch failed when its price could not be read at all', async () => {
			mockSimulateContract.mockRejectedValue(new Error('simulation failed'));
			mockReadContract.mockRejectedValue(new Error('rpc down'));
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			await keepFresh(prices);

			expect(prices.symbolsWithOracleFailure).toEqual([]);
		});

		it('does not fail the prices for a detected oracle failure, which is a price', async () => {
			simulate({ failed: ETH_PRICE });
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			await keepFresh(prices);

			expect(prices.error).toBe(null);
			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
			// A stale price isn't "every price was fresh"
			expect(prices.lastUpdated).toBe(null);
		});

		it('keeps existing price when both methods fail', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// Set initial price
			simulate(ETH_PRICE);
			await keepFresh(prices);
			expect(prices.prices.ETH).toBe(ETH_PRICE);

			// Both calls fail
			simulate(new Error('Simulation reverted'));
			mockReadContract.mockRejectedValueOnce(new Error('lastGoodPrice also failed'));

			await nextBlock();

			// Price should remain unchanged
			expect(prices.prices.ETH).toBe(ETH_PRICE);
		});

		it('fetches WSTETH price correctly', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE);

			await keepFresh(prices);

			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE);
		});

		it('fetches RETH price correctly', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);

			await keepFresh(prices);

			expect(prices.prices.RETH).toBe(RETH_PRICE);
		});
	});

	describe('reading every price', () => {
		it('fetches prices for all 3 branches in parallel', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);

			await keepFresh(prices);

			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE);
			expect(prices.prices.RETH).toBe(RETH_PRICE);
		});

		it('sets loading state during fetch', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockSimulateContract.mockReturnValueOnce(firstPromise);
			mockSimulateContract.mockResolvedValue(simResult(WSTETH_PRICE));

			stops.push(prices.keepFresh());
			expect(prices.loading).toBe(true);

			resolveFirst!(simResult(ETH_PRICE));
			await settled();

			expect(prices.loading).toBe(false);
		});

		it('sets lastUpdated after successful fetch', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			const testDate = new Date('2026-01-03T12:00:00Z');
			vi.setSystemTime(testDate);

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			await keepFresh(prices);

			expect(prices.lastUpdated).toEqual(testDate);
		});

		it('keeps lastUpdated when a price had to fall back', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));
			await keepFresh(prices);

			// A block later
			mockSimulateContract.mockImplementation((_config, { address }) =>
				address?.includes('1PriceFeed')
					? Promise.reject(new Error('Failed'))
					: Promise.resolve(simResult(ETH_PRICE))
			);
			mockReadContract.mockResolvedValue(ETH_PRICE);
			await nextBlock();

			expect(prices.lastUpdated).toEqual(new Date('2026-01-03T12:00:00Z'));
			expect(prices.isStale('WSTETH')).toBe(true);
			expect(prices.error).toBeNull();
		});

		it('clears error on successful fetch', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// A branch with neither a price nor a fallback is an error
			simulate(new Error('Simulation reverted'));
			mockReadContract.mockRejectedValueOnce(new Error('lastGoodPrice also failed'));
			await keepFresh(prices);
			expect(prices.error).not.toBe(null);

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));
			await nextBlock();

			expect(prices.error).toBe(null);
		});

		it('handles partial failures gracefully', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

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

			await keepFresh(prices);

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
		it('reads the prices not read yet, and nothing once they are held', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');
			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);
			const loaded = { ETH: ETH_PRICE, WSTETH: WSTETH_PRICE, RETH: RETH_PRICE };

			expect(await prices.loadedPrices()).toEqual(loaded);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
			expect(prices.prices.ETH).toBe(ETH_PRICE);

			expect(await prices.loadedPrices()).toEqual(loaded);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});
	});

	describe('derived: formattedPrices', () => {
		it('converts 18-decimal bigint to number', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE);

			await keepFresh(prices);

			expect(prices.formattedPrices.ETH).toBe(3500);
		});

		it('handles decimal precision correctly', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// Price with decimals: $3500.50
			const priceWithDecimals = 3500_500000000000000000n;
			simulate(priceWithDecimals);

			await keepFresh(prices);

			expect(prices.formattedPrices.ETH).toBeCloseTo(3500.5, 5);
		});

		it('returns undefined for unfetched prices', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			expect(prices.formattedPrices.WSTETH).toBeUndefined();
		});
	});

	describe('getPrice', () => {
		it('returns formatted price for symbol', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE);

			await keepFresh(prices);

			expect(prices.getPrice('WSTETH')).toBe(4000);
		});

		it('returns undefined for unfetched symbol', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			expect(prices.getPrice('RETH')).toBeUndefined();
		});
	});

	describe('getRawPrice', () => {
		it('returns raw bigint price for symbol', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);

			await keepFresh(prices);

			expect(prices.getRawPrice('RETH')).toBe(RETH_PRICE);
		});

		it('returns undefined for unfetched symbol', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			expect(prices.getRawPrice('ETH')).toBeUndefined();
		});
	});

	describe('keepFresh', () => {
		it('fetches prices immediately on start', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			stops.push(prices.keepFresh());

			// Reads every price at once (3 branches = 3 simulations)
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});

		// Every open tab polled in the background for pages nobody was viewing
		it('skips refreshes while the tab is hidden', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');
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
				const stop = prices.keepFresh();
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
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			stops.push(prices.keepFresh());
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockSimulateContract).toHaveBeenCalledTimes(6);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(mockSimulateContract).toHaveBeenCalledTimes(9);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			const cleanup = prices.keepFresh();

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
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			simulate(0n);

			await keepFresh(prices);

			expect(prices.prices.ETH).toBe(0n);
			expect(prices.formattedPrices.ETH).toBe(0);
		});

		it('handles very large prices correctly', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// Very high price: $100,000
			const highPrice = 100_000n * 10n ** 18n;
			simulate(highPrice);

			await keepFresh(prices);

			expect(prices.prices.ETH).toBe(highPrice);
			// Use toBeCloseTo for floating point comparison
			expect(prices.formattedPrices.ETH).toBeCloseTo(100000, 0);
		});

		it('handles very small prices correctly', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// Very small price: $0.001
			const smallPrice = 1n * 10n ** 15n; // 0.001 * 10^18
			simulate(smallPrice);

			await keepFresh(prices);

			expect(prices.prices.ETH).toBe(smallPrice);
			expect(prices.formattedPrices.ETH).toBeCloseTo(0.001, 6);
		});

		it('updates prices correctly on subsequent fetches', async () => {
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// First fetch
			simulate(ETH_PRICE);
			await keepFresh(prices);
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
			const { prices } = await import('#lib/stores/protocol/prices.svelte.js');

			// Fetch all
			simulate(ETH_PRICE, WSTETH_PRICE, RETH_PRICE);
			await keepFresh(prices);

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
