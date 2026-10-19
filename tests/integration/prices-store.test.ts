import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock wagmi: simulateContract carries the primary fetchPrice path,
// readContract the lastGoodPrice fallback
const mockReadContract = vi.fn();
const mockSimulateContract = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args),
	simulateContract: (...args: unknown[]) => mockSimulateContract(...args)
}));

// Mock web3 module
vi.mock('#lib/web3/index.js', () => ({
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

describe('PricesStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(async () => {
		// Each test loads its own store and query client, which listens for the
		// tab becoming visible while it is mounted: left mounted, it would read
		// again in a later test
		const { queryClient } = await import('#lib/utils/remote.svelte.js');
		queryClient.unmount();
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with undefined prices', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.prices.ETH).toBeUndefined();
			expect(prices.prices.WSTETH).toBeUndefined();
			expect(prices.prices.RETH).toBeUndefined();
		});

		it('starts with correct loading/error state', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.loading).toBe(false);
			expect(prices.error).toBe(null);
			expect(prices.lastUpdated).toBe(null);
		});

		it('hasAnyPrice is false initially', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.hasAnyPrice).toBe(false);
		});

		it('formattedPrices are undefined initially', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.formattedPrices.ETH).toBeUndefined();
			expect(prices.formattedPrices.WSTETH).toBeUndefined();
			expect(prices.formattedPrices.RETH).toBeUndefined();
		});
	});

	describe('fetchPrice', () => {
		it('simulates PriceFeed.fetchPrice with the zero address', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));

			await prices.fetchPrice(0);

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
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockRejectedValueOnce(new Error('RPC rejected simulation'));
			mockReadContract.mockResolvedValueOnce(ETH_PRICE);

			await prices.fetchPrice(0);

			expect(mockSimulateContract).toHaveBeenCalledTimes(1);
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
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockRejectedValueOnce(new Error('RPC rejected simulation'));
			mockReadContract.mockResolvedValueOnce(ETH_PRICE);
			expect(await prices.fetchPrice(0)).toBe('stale');
			expect(prices.isStale('ETH')).toBe(true);

			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));
			expect(await prices.fetchPrice(0)).toBe('fresh');
			expect(prices.isStale('ETH')).toBe(false);
		});

		// A branch's oracle failing makes fetchPrice shut the branch down and
		// return (lastGoodPrice, true). The simulation can't persist the
		// shutdown, so until a transaction that accepts the flag lands the
		// branch isn't shut down, the price is a frozen one, and every
		// BorrowerOperations write that fetches it reverts NewOracleFailureDetected
		it('flags a detected oracle failure, and treats its price as stale', async () => {
			mockSimulateContract.mockResolvedValue({ result: [ETH_PRICE, true] });
			const { prices } = await import('#lib/stores/prices.svelte.js');

			const outcome = await prices.fetchPrice(0);

			expect(outcome).toBe('stale');
			expect(prices.hasOracleFailure('ETH')).toBe(true);
			expect(prices.isStale('ETH')).toBe(true);
			expect(prices.getPrice('ETH')).toBe(3500);
			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
		});

		it('clears the flag once the oracle answers again', async () => {
			mockSimulateContract.mockResolvedValueOnce({ result: [ETH_PRICE, true] });
			const { prices } = await import('#lib/stores/prices.svelte.js');
			await prices.fetchPrice(0);

			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));
			const outcome = await prices.fetchPrice(0);

			expect(outcome).toBe('fresh');
			expect(prices.hasOracleFailure('ETH')).toBe(false);
			expect(prices.isStale('ETH')).toBe(false);
			expect(prices.symbolsWithOracleFailure).toEqual([]);
		});

		it('does not call a branch failed when its price could not be read at all', async () => {
			mockSimulateContract.mockRejectedValue(new Error('simulation failed'));
			mockReadContract.mockRejectedValue(new Error('rpc down'));
			const { prices } = await import('#lib/stores/prices.svelte.js');

			await prices.fetchPrice(0);

			expect(prices.hasOracleFailure('ETH')).toBe(false);
		});

		it('does not fail fetchAllPrices for a detected oracle failure, which is a price', async () => {
			mockSimulateContract
				.mockResolvedValueOnce({ result: [ETH_PRICE, true] })
				.mockResolvedValueOnce(simResult(WSTETH_PRICE))
				.mockResolvedValueOnce(simResult(RETH_PRICE));
			const { prices } = await import('#lib/stores/prices.svelte.js');

			await prices.fetchAllPrices();

			expect(prices.error).toBe(null);
			expect(prices.symbolsWithOracleFailure).toEqual(['ETH']);
			// A stale price isn't "every price was fresh"
			expect(prices.lastUpdated).toBe(null);
		});

		it('keeps existing price when both methods fail', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// Set initial price
			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));
			await prices.fetchPrice(0);
			expect(prices.prices.ETH).toBe(ETH_PRICE);

			// Both calls fail
			mockSimulateContract.mockRejectedValueOnce(new Error('Simulation reverted'));
			mockReadContract.mockRejectedValueOnce(new Error('lastGoodPrice also failed'));

			await prices.fetchPrice(0);

			// Price should remain unchanged
			expect(prices.prices.ETH).toBe(ETH_PRICE);
		});

		it('handles invalid branchId gracefully', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			await prices.fetchPrice(99 as any); // Invalid branch

			expect(mockSimulateContract).not.toHaveBeenCalled();
			expect(mockReadContract).not.toHaveBeenCalled();
		});

		it('fetches WSTETH price correctly', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(WSTETH_PRICE));

			await prices.fetchPrice(1);

			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE);
		});

		it('fetches RETH price correctly', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(RETH_PRICE));

			await prices.fetchPrice(2);

			expect(prices.prices.RETH).toBe(RETH_PRICE);
		});
	});

	describe('fetchAllPrices', () => {
		it('fetches prices for all 3 branches in parallel', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract
				.mockResolvedValueOnce(simResult(ETH_PRICE))
				.mockResolvedValueOnce(simResult(WSTETH_PRICE))
				.mockResolvedValueOnce(simResult(RETH_PRICE));

			await prices.fetchAllPrices();

			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE);
			expect(prices.prices.RETH).toBe(RETH_PRICE);
		});

		it('sets loading state during fetch', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockSimulateContract.mockReturnValueOnce(firstPromise);
			mockSimulateContract.mockResolvedValue(simResult(WSTETH_PRICE));

			const fetchPromise = prices.fetchAllPrices();
			expect(prices.loading).toBe(true);

			resolveFirst!(simResult(ETH_PRICE));
			await fetchPromise;

			expect(prices.loading).toBe(false);
		});

		it('sets lastUpdated after successful fetch', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			const testDate = new Date('2026-01-03T12:00:00Z');
			vi.setSystemTime(testDate);

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			await prices.fetchAllPrices();

			expect(prices.lastUpdated).toEqual(testDate);
		});

		it('keeps lastUpdated when a price had to fall back', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			vi.setSystemTime(new Date('2026-01-03T12:00:00Z'));
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));
			await prices.fetchAllPrices();

			vi.setSystemTime(new Date('2026-01-03T12:00:30Z'));
			mockSimulateContract.mockImplementation((_config, { address }) =>
				address?.includes('1PriceFeed')
					? Promise.reject(new Error('Failed'))
					: Promise.resolve(simResult(ETH_PRICE))
			);
			mockReadContract.mockResolvedValue(ETH_PRICE);
			await prices.fetchAllPrices();

			expect(prices.lastUpdated).toEqual(new Date('2026-01-03T12:00:00Z'));
			expect(prices.isStale('WSTETH')).toBe(true);
			expect(prices.error).toBeNull();
		});

		it('clears error on successful fetch', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// Force an error state (note: individual fetchPrice errors don't propagate)
			// We need to test that error is cleared even if it was set previously
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			await prices.fetchAllPrices();

			expect(prices.error).toBe(null);
		});

		it('handles partial failures gracefully', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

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

			await prices.fetchAllPrices();

			expect(prices.prices.ETH).toBe(ETH_PRICE);
			expect(prices.prices.WSTETH).toBeUndefined(); // Failed
			expect(prices.prices.RETH).toBe(RETH_PRICE);
			expect(prices.loading).toBe(false);
			// A branch with neither a price nor a fallback is an error, whatever the others did
			expect(prices.error?.message).toBe('Failed to fetch one or more prices');
		});
	});

	describe('derived: formattedPrices', () => {
		it('converts 18-decimal bigint to number', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));

			await prices.fetchPrice(0);

			expect(prices.formattedPrices.ETH).toBe(3500);
		});

		it('handles decimal precision correctly', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// Price with decimals: $3500.50
			const priceWithDecimals = 3500_500000000000000000n;
			mockSimulateContract.mockResolvedValueOnce(simResult(priceWithDecimals));

			await prices.fetchPrice(0);

			expect(prices.formattedPrices.ETH).toBeCloseTo(3500.5, 5);
		});

		it('returns undefined for unfetched prices', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.formattedPrices.WSTETH).toBeUndefined();
		});
	});

	describe('derived: hasAnyPrice', () => {
		it('returns true when at least one price is loaded', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));

			await prices.fetchPrice(0);

			expect(prices.hasAnyPrice).toBe(true);
		});

		it('returns false when no prices are loaded', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.hasAnyPrice).toBe(false);
		});
	});

	describe('getPrice', () => {
		it('returns formatted price for symbol', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(WSTETH_PRICE));

			await prices.fetchPrice(1);

			expect(prices.getPrice('WSTETH')).toBe(4000);
		});

		it('returns undefined for unfetched symbol', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.getPrice('RETH')).toBeUndefined();
		});
	});

	describe('getRawPrice', () => {
		it('returns raw bigint price for symbol', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(RETH_PRICE));

			await prices.fetchPrice(2);

			expect(prices.getRawPrice('RETH')).toBe(RETH_PRICE);
		});

		it('returns undefined for unfetched symbol', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			expect(prices.getRawPrice('ETH')).toBeUndefined();
		});
	});

	describe('startAutoRefresh', () => {
		it('fetches prices immediately on start', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			prices.startAutoRefresh(30000);

			// Should call fetchAllPrices immediately (3 branches = 3 simulations)
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});

		// Every open tab polled in the background for pages nobody was viewing
		it('skips refreshes while the tab is hidden', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');
			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));
			let visibility: DocumentVisibilityState = 'hidden';
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				get: () => visibility
			});
			try {
				const stop = prices.startAutoRefresh(30000);
				await vi.advanceTimersByTimeAsync(90000);
				expect(mockSimulateContract).toHaveBeenCalledTimes(3);

				visibility = 'visible';
				window.dispatchEvent(new Event('visibilitychange'));
				await vi.advanceTimersByTimeAsync(0);
				expect(mockSimulateContract).toHaveBeenCalledTimes(6);
				stop();
			} finally {
				Reflect.deleteProperty(document, 'visibilityState');
			}
		});

		it('fetches prices at specified interval', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			prices.startAutoRefresh(30000);

			// Initial fetch
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			// Advance time by 30 seconds
			await vi.advanceTimersByTimeAsync(30000);

			// Should have fetched again
			expect(mockSimulateContract).toHaveBeenCalledTimes(6);

			// Advance another 30 seconds
			await vi.advanceTimersByTimeAsync(30000);

			expect(mockSimulateContract).toHaveBeenCalledTimes(9);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			const cleanup = prices.startAutoRefresh(30000);

			// Initial fetch
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			// Cleanup
			cleanup();

			// Advance time
			await vi.advanceTimersByTimeAsync(30000);

			// Should NOT have fetched again
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);
		});

		it('uses default interval when not specified', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			prices.startAutoRefresh(); // Default 30000ms

			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			// Advance by 29 seconds - should not trigger
			await vi.advanceTimersByTimeAsync(29000);
			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			// Advance 1 more second - should trigger
			await vi.advanceTimersByTimeAsync(1000);
			expect(mockSimulateContract).toHaveBeenCalledTimes(6);
		});

		it('supports custom interval', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValue(simResult(ETH_PRICE));

			prices.startAutoRefresh(10000); // 10 seconds

			expect(mockSimulateContract).toHaveBeenCalledTimes(3);

			// Advance by 10 seconds
			await vi.advanceTimersByTimeAsync(10000);
			expect(mockSimulateContract).toHaveBeenCalledTimes(6);
		});
	});

	describe('edge cases', () => {
		it('handles zero price correctly', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			mockSimulateContract.mockResolvedValueOnce(simResult(0n));

			await prices.fetchPrice(0);

			expect(prices.prices.ETH).toBe(0n);
			expect(prices.formattedPrices.ETH).toBe(0);
		});

		it('handles very large prices correctly', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// Very high price: $100,000
			const highPrice = 100_000n * 10n ** 18n;
			mockSimulateContract.mockResolvedValueOnce(simResult(highPrice));

			await prices.fetchPrice(0);

			expect(prices.prices.ETH).toBe(highPrice);
			// Use toBeCloseTo for floating point comparison
			expect(prices.formattedPrices.ETH).toBeCloseTo(100000, 0);
		});

		it('handles very small prices correctly', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// Very small price: $0.001
			const smallPrice = 1n * 10n ** 15n; // 0.001 * 10^18
			mockSimulateContract.mockResolvedValueOnce(simResult(smallPrice));

			await prices.fetchPrice(0);

			expect(prices.prices.ETH).toBe(smallPrice);
			expect(prices.formattedPrices.ETH).toBeCloseTo(0.001, 6);
		});

		it('updates prices correctly on subsequent fetches', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// First fetch
			mockSimulateContract.mockResolvedValueOnce(simResult(ETH_PRICE));
			await prices.fetchPrice(0);
			expect(prices.prices.ETH).toBe(ETH_PRICE);

			// Second fetch with new price
			const newPrice = 4000n * 10n ** 18n;
			mockSimulateContract.mockResolvedValueOnce(simResult(newPrice));
			await prices.fetchPrice(0);

			expect(prices.prices.ETH).toBe(newPrice);
			expect(prices.formattedPrices.ETH).toBe(4000);
		});

		it('preserves other prices when updating one', async () => {
			const { prices } = await import('#lib/stores/prices.svelte.js');

			// Fetch all
			mockSimulateContract
				.mockResolvedValueOnce(simResult(ETH_PRICE))
				.mockResolvedValueOnce(simResult(WSTETH_PRICE))
				.mockResolvedValueOnce(simResult(RETH_PRICE));

			await prices.fetchAllPrices();

			// Update only ETH
			const newEthPrice = 4000n * 10n ** 18n;
			mockSimulateContract.mockResolvedValueOnce(simResult(newEthPrice));
			await prices.fetchPrice(0);

			expect(prices.prices.ETH).toBe(newEthPrice);
			expect(prices.prices.WSTETH).toBe(WSTETH_PRICE); // Unchanged
			expect(prices.prices.RETH).toBe(RETH_PRICE); // Unchanged
		});
	});
});
