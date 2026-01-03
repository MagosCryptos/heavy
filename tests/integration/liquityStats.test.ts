/**
 * Integration tests for liquityStats store
 *
 * These tests verify that:
 * 1. Stats are fetched and transformed correctly from the API
 * 2. Branch data is normalized (WETH -> ETH)
 * 3. APY getters return correct percentages
 * 4. Loading and error states are handled properly
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the env module before importing the store
vi.mock('$lib/web3/env', () => ({
	LIQUITY_STATS_URL: 'https://api.liquity.org/v2/ethereum.json'
}));

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Import after mocks
import { liquityStats } from '$lib/stores/liquityStats.svelte';

// Sample API response matching real API structure
const mockApiResponse = {
	total_bold_supply: '50000000000000000000000000', // 50M BOLD
	total_debt_pending: '45000000000000000000000000', // 45M BOLD
	total_coll_value: '100000000000000000000000000', // 100M USD
	total_sp_deposits: '20000000000000000000000000', // 20M BOLD
	total_value_locked: '150000000000000000000000000', // 150M USD
	max_sp_apy: '85000000000000000', // 8.5%
	prices: {
		ETH: '3000000000000000000000', // $3000
		WSTETH: '3500000000000000000000', // $3500
		RETH: '3200000000000000000000' // $3200
	},
	branch: {
		WETH: {
			coll_active: '10000000000000000000000', // 10,000 ETH
			coll_default: '100000000000000000000', // 100 ETH
			coll_price: '3000000000000000000000',
			sp_deposits: '8000000000000000000000000', // 8M BOLD
			interest_accrual_1y: '400000000000000000000000', // 400K BOLD
			interest_pending: '50000000000000000000000', // 50K BOLD
			batch_management_fees_pending: '5000000000000000000000', // 5K BOLD
			debt_pending: '15000000000000000000000000', // 15M BOLD
			coll_value: '30000000000000000000000000', // 30M USD
			sp_apy: '75000000000000000', // 7.5%
			sp_apy_avg_1d: '72000000000000000', // 7.2%
			sp_apy_avg_7d: '78000000000000000', // 7.8%
			value_locked: '50000000000000000000000000' // 50M USD
		},
		WSTETH: {
			coll_active: '5000000000000000000000',
			coll_default: '50000000000000000000',
			coll_price: '3500000000000000000000',
			sp_deposits: '6000000000000000000000000',
			interest_accrual_1y: '300000000000000000000000',
			interest_pending: '30000000000000000000000',
			batch_management_fees_pending: '3000000000000000000000',
			debt_pending: '10000000000000000000000000',
			coll_value: '17500000000000000000000000',
			sp_apy: '65000000000000000', // 6.5%
			sp_apy_avg_7d: '68000000000000000', // 6.8%
			value_locked: '40000000000000000000000000'
		},
		RETH: {
			coll_active: '3000000000000000000000',
			coll_default: '30000000000000000000',
			coll_price: '3200000000000000000000',
			sp_deposits: '6000000000000000000000000',
			interest_accrual_1y: '250000000000000000000000',
			interest_pending: '25000000000000000000000',
			batch_management_fees_pending: '2500000000000000000000',
			debt_pending: '8000000000000000000000000',
			coll_value: '9600000000000000000000000',
			sp_apy: '55000000000000000', // 5.5%
			value_locked: '30000000000000000000000000'
		}
	},
	boldYield: [
		{
			asset: 'BOLD',
			weekly_apr: '50000000000000000', // 5%
			tvl: '10000000000000000000000000', // 10M
			link: 'https://example.com/yield',
			protocol: 'Example Protocol'
		}
	],
	sBOLD: {
		protocol: 'Liquity',
		asset: 'sBOLD',
		link: 'https://app.liquity.org/sbold',
		weekly_apr: 60000000000000000, // 6%
		total_apr: '6.0%',
		tvl: 5000000000000000000000000 // 5M
	},
	yBOLD: null
};

describe('LiquityStats Store', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		// Reset store state
		liquityStats.stats = null;
		liquityStats.loading = false;
		liquityStats.error = null;
		liquityStats.lastUpdated = null;
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	describe('fetchStats', () => {
		it('fetches and transforms stats correctly', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats).not.toBeNull();
			expect(liquityStats.loading).toBe(false);
			expect(liquityStats.error).toBeNull();
			expect(liquityStats.lastUpdated).toBeInstanceOf(Date);
		});

		it('normalizes WETH to ETH in branch data', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			await liquityStats.fetchStats();

			// WETH should be mapped to ETH
			expect(liquityStats.stats?.branch.ETH).toBeDefined();
			expect(liquityStats.stats?.branch.ETH.spApy).toBe(75000000000000000n);
		});

		it('parses bigint values correctly', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.totalBoldSupply).toBe(50000000000000000000000000n);
			expect(liquityStats.stats?.maxSpApy).toBe(85000000000000000n);
		});

		it('sets loading state during fetch', async () => {
			let loadingDuringFetch = false;
			mockFetch.mockImplementationOnce(() => {
				loadingDuringFetch = liquityStats.loading;
				return Promise.resolve({
					ok: true,
					json: () => Promise.resolve(mockApiResponse)
				});
			});

			await liquityStats.fetchStats();

			expect(loadingDuringFetch).toBe(true);
			expect(liquityStats.loading).toBe(false);
		});

		it('handles fetch errors', async () => {
			mockFetch.mockRejectedValueOnce(new Error('Network error'));

			await liquityStats.fetchStats();

			expect(liquityStats.stats).toBeNull();
			expect(liquityStats.error).toBeInstanceOf(Error);
			expect(liquityStats.error?.message).toBe('Network error');
			expect(liquityStats.loading).toBe(false);
		});

		it('handles non-OK response', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: false,
				status: 500
			});

			await liquityStats.fetchStats();

			expect(liquityStats.error).toBeInstanceOf(Error);
			expect(liquityStats.error?.message).toContain('500');
		});

		it('includes all branch data', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.branch.ETH).toBeDefined();
			expect(liquityStats.stats?.branch.WSTETH).toBeDefined();
			expect(liquityStats.stats?.branch.RETH).toBeDefined();
		});

		it('transforms boldYield array', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.boldYield).toHaveLength(1);
			expect(liquityStats.stats?.boldYield[0].protocol).toBe('Example Protocol');
			expect(liquityStats.stats?.boldYield[0].weeklyApr).toBe(50000000000000000n);
		});

		it('handles null sBOLD/yBOLD', async () => {
			const responseWithNullVaults = {
				...mockApiResponse,
				sBOLD: null,
				yBOLD: null
			};
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(responseWithNullVaults)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.sBOLD).toBeNull();
			expect(liquityStats.stats?.yBOLD).toBeNull();
		});

		it('transforms sBOLD vault stats', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.sBOLD).not.toBeNull();
			expect(liquityStats.stats?.sBOLD?.protocol).toBe('Liquity');
			expect(liquityStats.stats?.sBOLD?.totalApr).toBe('6.0%');
		});
	});

	describe('getSpApy', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			await liquityStats.fetchStats();
		});

		it('returns APY as percentage for ETH', () => {
			const apy = liquityStats.getSpApy('ETH');
			expect(apy).toBe(7.5); // 7.5%
		});

		it('returns APY as percentage for WSTETH', () => {
			const apy = liquityStats.getSpApy('WSTETH');
			expect(apy).toBe(6.5);
		});

		it('returns APY as percentage for RETH', () => {
			const apy = liquityStats.getSpApy('RETH');
			expect(apy).toBe(5.5);
		});

		it('returns null when stats not loaded', () => {
			liquityStats.stats = null;
			expect(liquityStats.getSpApy('ETH')).toBeNull();
		});
	});

	describe('getSpApy7d', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			await liquityStats.fetchStats();
		});

		it('returns 7-day average APY for ETH', () => {
			const apy = liquityStats.getSpApy7d('ETH');
			expect(apy).toBe(7.8); // 7.8%
		});

		it('returns 7-day average APY for WSTETH', () => {
			const apy = liquityStats.getSpApy7d('WSTETH');
			expect(apy).toBe(6.8);
		});

		it('returns null when 7d average not available', () => {
			// RETH doesn't have sp_apy_avg_7d in mock
			const apy = liquityStats.getSpApy7d('RETH');
			expect(apy).toBeNull();
		});
	});

	describe('getPrice', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			await liquityStats.fetchStats();
		});

		it('returns price for ETH', () => {
			const price = liquityStats.getPrice('ETH');
			expect(price).toBe(3000000000000000000000n); // $3000
		});

		it('returns price for WSTETH', () => {
			const price = liquityStats.getPrice('WSTETH');
			expect(price).toBe(3500000000000000000000n);
		});

		it('returns null for unknown symbol', () => {
			expect(liquityStats.getPrice('UNKNOWN')).toBeNull();
		});

		it('returns null when stats not loaded', () => {
			liquityStats.stats = null;
			expect(liquityStats.getPrice('ETH')).toBeNull();
		});
	});

	describe('maxSpApyPercent', () => {
		it('returns max APY as percentage', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			await liquityStats.fetchStats();

			expect(liquityStats.maxSpApyPercent).toBe(8.5);
		});

		it('returns null when stats not loaded', () => {
			expect(liquityStats.maxSpApyPercent).toBeNull();
		});
	});

	describe('isConfigured', () => {
		it('returns true when URL is configured', () => {
			expect(liquityStats.isConfigured).toBe(true);
		});
	});

	describe('startAutoRefresh', () => {
		it('fetches immediately and returns cleanup function', async () => {
			mockFetch.mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			vi.useFakeTimers();

			const cleanup = liquityStats.startAutoRefresh(60000);

			// Should fetch immediately
			expect(mockFetch).toHaveBeenCalledTimes(1);

			// Advance time and check for refresh
			await vi.advanceTimersByTimeAsync(60000);
			expect(mockFetch).toHaveBeenCalledTimes(2);

			// Cleanup should stop the interval
			cleanup();
			await vi.advanceTimersByTimeAsync(60000);
			expect(mockFetch).toHaveBeenCalledTimes(2); // No additional calls

			vi.useRealTimers();
		});
	});

	describe('Edge Cases', () => {
		it('handles empty boldYield array', async () => {
			const responseWithEmptyYield = {
				...mockApiResponse,
				boldYield: []
			};
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(responseWithEmptyYield)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.boldYield).toEqual([]);
		});

		it('handles missing optional fields', async () => {
			const minimalResponse = {
				total_bold_supply: '1000000000000000000000',
				total_debt_pending: '900000000000000000000',
				total_coll_value: '2000000000000000000000',
				total_sp_deposits: '500000000000000000000',
				total_value_locked: '3000000000000000000000',
				max_sp_apy: '50000000000000000',
				prices: {},
				branch: {}
			};
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(minimalResponse)
			});

			await liquityStats.fetchStats();

			expect(liquityStats.stats?.boldYield).toEqual([]);
			expect(liquityStats.stats?.sBOLD).toBeNull();
			expect(liquityStats.stats?.yBOLD).toBeNull();
		});
	});
});
