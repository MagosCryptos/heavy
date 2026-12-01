/**
 * Integration tests for liquityStats state object
 *
 * These tests verify that:
 * 1. Stats are fetched and transformed correctly from the API
 * 2. Branch data is normalized (WETH -> ETH)
 * 3. APY getters return correct percentages
 * 4. Loading and error states are handled properly
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the env module before importing the state object
vi.mock('#lib/internals/web3/env.js', () => ({
	LIQUITY_STATS_URL: 'https://api.liquity.org/v2/ethereum.json'
}));

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Import after mocks
import { liquityStats, readLiquityStats } from '#lib/state/protocol/liquityStats.svelte.js';
import { invalidate } from '#lib/web3state/invalidation.js';
import { emptyRead, show } from '#lib/web3state/testing.svelte.js';
import { retryDelay, SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

// Sample API response matching real API structure
const mockApiResponse = {
	total_bold_supply: '50000000', // 50M BOLD
	total_debt_pending: '680', // pending interest + batch fees, not debt
	total_coll_value: '100000000', // 100M USD
	total_sp_deposits: '20000000', // 20M BOLD
	total_value_locked: '150000000', // 150M USD
	max_sp_apy: '0.085', // 8.5%
	prices: {
		ETH: '3000', // $3000
		WSTETH: '3500', // $3500
		RETH: '3200' // $3200
	},
	branch: {
		WETH: {
			coll_active: '10000', // 10,000 ETH
			coll_default: '100', // 100 ETH
			coll_price: '3000',
			sp_deposits: '8000000', // 8M BOLD
			interest_accrual_1y: '400000', // 400K BOLD
			interest_pending: '50000', // 50K BOLD
			batch_management_fees_pending: '5000', // 5K BOLD
			// debt_pending is interest and batch fees not yet applied (tens of
			// BOLD live), not the branch debt; that is `debt`
			debt_pending: '64',
			debt: '12000000', // 12M BOLD
			interest_rate_avg: '0.034', // 3.4%
			coll_value: '30000000', // 30M USD
			sp_apy: '0.075', // 7.5%
			sp_apy_avg_1d: '0.072', // 7.2%
			sp_apy_avg_7d: '0.078', // 7.8%
			value_locked: '50000000' // 50M USD
		},
		WSTETH: {
			coll_active: '5000',
			coll_default: '50',
			coll_price: '3500',
			sp_deposits: '6000000',
			interest_accrual_1y: '300000',
			interest_pending: '30000',
			batch_management_fees_pending: '3000',
			debt_pending: '125',
			debt: '21000000',
			interest_rate_avg: '0.0252',
			coll_value: '17500000',
			sp_apy: '0.065', // 6.5%
			sp_apy_avg_7d: '0.068', // 6.8%
			value_locked: '40000000'
		},
		RETH: {
			coll_active: '3000',
			coll_default: '30',
			coll_price: '3200',
			sp_deposits: '6000000',
			interest_accrual_1y: '250000',
			interest_pending: '25000',
			batch_management_fees_pending: '2500',
			debt_pending: '561',
			coll_value: '9600000',
			sp_apy: '0.055', // 5.5%
			value_locked: '30000000'
		}
	},
	boldYield: [
		{
			asset: 'BOLD',
			weekly_apr: '0.05', // 5%
			tvl: '10000000', // 10M
			link: 'https://example.com/yield',
			protocol: 'Example Protocol'
		}
	],
	sBOLD: {
		protocol: 'Liquity',
		asset: 'sBOLD',
		link: 'https://app.liquity.org/sbold',
		weekly_apr: 0.06, // 6%
		total_apr: '6.0%',
		tvl: 5000000 // 5M
	},
	yBOLD: null
};

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** A page shows the stats from now on, until the stop it returns: showing them is what reads them */
function watch(): () => void {
	const stop = show(() => liquityStats.stats);
	stops.push(stop);
	return stop;
}

/** Forgets what the state object holds, as a state object nobody has fetched for */
async function unload() {
	emptyRead(readLiquityStats, []);
	await vi.waitFor(() => expect(liquityStats.stats).toBeNull());
}

/** Fetches the sample response with `change` applied to a copy of it, as the first page to show the stats would */
async function fetchChanged(change: (response: typeof mockApiResponse) => void) {
	const response = structuredClone(mockApiResponse);
	change(response);
	mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(response) });
	stops.splice(0).forEach((stop) => stop());
	await settled();
	await unload();
	watch();
	await settled();
}

describe('liquityStats', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await unload();
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.restoreAllMocks();
	});

	describe('reading', () => {
		it('fetches and transforms stats correctly', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			watch();
			await settled();

			expect(liquityStats.stats).not.toBeNull();
			expect(liquityStats.loading).toBe(false);
			expect(liquityStats.error).toBeNull();
		});

		it('normalizes WETH to ETH in branch data', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			watch();
			await settled();

			// WETH should be mapped to ETH
			expect(liquityStats.stats?.branch.ETH).toBeDefined();
			expect(liquityStats.stats?.branch.ETH.spApy).toBe(75000000000000000n);
		});

		it('parses bigint values correctly', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			watch();
			await settled();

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

			watch();
			await settled();

			expect(loadingDuringFetch).toBe(true);
			expect(liquityStats.loading).toBe(false);
		});

		it('handles fetch errors', async () => {
			mockFetch.mockRejectedValueOnce(new Error('Network error'));

			watch();
			await settled();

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

			watch();
			await settled();

			expect(liquityStats.error).toBeInstanceOf(Error);
			expect(liquityStats.error?.message).toContain('500');
		});

		it('includes all branch data', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			watch();
			await settled();

			expect(liquityStats.stats?.branch.ETH).toBeDefined();
			expect(liquityStats.stats?.branch.WSTETH).toBeDefined();
			expect(liquityStats.stats?.branch.RETH).toBeDefined();
		});

		it('transforms boldYield array', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			watch();
			await settled();

			expect(liquityStats.stats?.boldYield).toHaveLength(1);
			expect(liquityStats.stats?.boldYield[0]!.protocol).toBe('Example Protocol');
			expect(liquityStats.stats?.boldYield[0]!.weeklyApr).toBe(50000000000000000n);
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

			watch();
			await settled();

			expect(liquityStats.stats?.sBOLD).toBeNull();
			expect(liquityStats.stats?.yBOLD).toBeNull();
		});

		it('transforms sBOLD vault stats', async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});

			watch();
			await settled();

			expect(liquityStats.stats?.sBOLD).not.toBeNull();
			expect(liquityStats.stats?.sBOLD?.protocol).toBe('Liquity');
			expect(liquityStats.stats?.sBOLD?.totalApr).toBe('6.0%');
		});

		// Kept as loaded, such a body showed dashes and was never read again
		it.each<[string, (body: Record<string, unknown>) => void]>([
			['the branches as a list', (body) => (body.branch = [])],
			['a branch that is not an object', (body) => (body.branch = { WETH: 'n/a' })],
			['the prices as a list', (body) => (body.prices = [])],
			['the yield sources as an object', (body) => (body.boldYield = {})],
			['a vault that is not an object', (body) => (body.sBOLD = 'n/a')]
		])('refuses a body with %s', async (_, change) => {
			await fetchChanged((response) => change(response as unknown as Record<string, unknown>));

			expect(liquityStats.stats).toBeNull();
			expect(liquityStats.error?.message).toBe('The Liquity API answered with an unexpected shape');
		});

		it('takes a body with no yield sources and no vaults', async () => {
			await fetchChanged((response) => {
				const body = response as unknown as Record<string, unknown>;
				delete body.boldYield;
				delete body.sBOLD;
				body.yBOLD = null;
			});

			expect(liquityStats.error).toBeNull();
			expect(liquityStats.stats?.boldYield).toEqual([]);
			expect(liquityStats.stats?.sBOLD).toBeNull();
		});
	});

	// Every page that shows a figure from the stats reads them, not the
	// dashboard alone. An error used to end that for good, until a reload.
	describe('as pages come to show them', () => {
		const ok = () => ({ ok: true, json: () => Promise.resolve(mockApiResponse) });

		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['Date'] });
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		it('fetches once, and not again for the next page that shows them within five blocks', async () => {
			mockFetch.mockResolvedValue(ok());

			const leave = watch();
			await settled();
			expect(liquityStats.isLoaded).toBe(true);
			leave();
			await settled();
			vi.setSystemTime(Date.now() + SLOW_REFRESH_MS - 1);
			const leaveAgain = watch();
			await settled();
			expect(mockFetch).toHaveBeenCalledTimes(1);

			leaveAgain();
			await settled();
			vi.setSystemTime(Date.now() + 1);
			watch();
			await settled();
			expect(mockFetch).toHaveBeenCalledTimes(2);
		});

		// The API's file is written on the service's own schedule: a
		// transaction of the app's is not in it by the time it lands
		it('does not fetch again after a transaction, whatever it changed', async () => {
			mockFetch.mockResolvedValue(ok());
			watch();
			await settled();
			expect(liquityStats.isLoaded).toBe(true);

			await invalidate(['earn', 'branches', 'sbold']);
			await invalidate();

			expect(mockFetch).toHaveBeenCalledTimes(1);
		});

		// On the schedule a retried read keeps (utils/timing.ts), not
		// a 30 s of its own, and on its own: a page that asks meanwhile adds no read
		it('reads again after a failure, waiting longer after each', async () => {
			vi.useFakeTimers();
			vi.spyOn(console, 'error').mockImplementation(() => {});
			mockFetch
				.mockRejectedValueOnce(new Error('down'))
				.mockRejectedValueOnce(new Error('still down'))
				.mockResolvedValue(ok());

			watch();
			await vi.advanceTimersByTimeAsync(0);
			expect(liquityStats.error).not.toBeNull();
			// A second page that shows them meanwhile adds no read
			watch();
			await vi.advanceTimersByTimeAsync(retryDelay(1) - 1);
			expect(mockFetch).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockFetch).toHaveBeenCalledTimes(2);

			// The second failure waits the second step, not the first again
			await vi.advanceTimersByTimeAsync(retryDelay(2) - 1);
			expect(mockFetch).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(1);

			expect(mockFetch).toHaveBeenCalledTimes(3);
			expect(liquityStats.isLoaded).toBe(true);
			expect(liquityStats.error).toBeNull();
		});

		// The dashboard and a page asking at once share one read, and each
		// counted its failure, so the first retry waited the second step
		it('counts a failed read that two callers awaited once', async () => {
			vi.useFakeTimers();
			vi.spyOn(console, 'error').mockImplementation(() => {});
			mockFetch.mockRejectedValueOnce(new Error('down')).mockResolvedValue(ok());

			watch();
			watch();
			await settled();
			expect(mockFetch).toHaveBeenCalledTimes(1);
			expect(liquityStats.error).not.toBeNull();

			await vi.advanceTimersByTimeAsync(retryDelay(1));
			expect(mockFetch).toHaveBeenCalledTimes(2);
			expect(liquityStats.isLoaded).toBe(true);
		});
	});

	describe('with no URL configured', () => {
		afterEach(() => {
			vi.doUnmock('#lib/internals/web3/env.js');
			vi.useRealTimers();
		});

		it('says so, reads nothing, and is not tried again', async () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.resetModules();
			vi.doMock('#lib/internals/web3/env.js', () => ({ LIQUITY_STATS_URL: '' }));
			const { liquityStats: unconfigured } =
				await import('#lib/state/protocol/liquityStats.svelte.js');

			const { show: showThere } = await import('#lib/web3state/testing.svelte.js');
			stops.push(showThere(() => unconfigured.stats));
			await settled();
			vi.advanceTimersByTime(retryDelay(99));

			expect(unconfigured.error?.message).toBe('LIQUITY_STATS_URL is not configured');
			expect(mockFetch).not.toHaveBeenCalled();
		});
	});

	describe('getSpApy', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			watch();
			await settled();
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

		it('returns null when stats not loaded', async () => {
			await unload();
			expect(liquityStats.getSpApy('ETH')).toBeNull();
		});

		// !0n is true: a pool that pays nothing read as "no figure", and
		// dropped out of the sBOLD APR as though it had no data
		it('returns 0 for a pool whose APY really is 0', async () => {
			await fetchChanged((response) => {
				response.max_sp_apy = '0';
				response.branch.WETH.sp_apy = '0';
				response.branch.WETH.sp_apy_avg_7d = '0';
			});

			expect(liquityStats.getSpApy('ETH')).toBe(0);
			expect(liquityStats.getSpApy7d('ETH')).toBe(0);
		});
	});

	describe('getSpApy1d', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			watch();
			await settled();
		});

		it('returns the 1-day average APY, not the current or the 7-day one', () => {
			expect(liquityStats.getSpApy1d('ETH')).toBe(7.2);
		});

		it('returns null when the 1d average is not available', () => {
			// WSTETH has sp_apy_avg_7d but no sp_apy_avg_1d in the mock
			expect(liquityStats.getSpApy1d('WSTETH')).toBeNull();
		});

		it('returns 0 for a 1d average of 0, which is a figure', async () => {
			await fetchChanged((response) => {
				response.branch.WETH.sp_apy_avg_1d = '0';
			});

			expect(liquityStats.getSpApy1d('ETH')).toBe(0);
		});
	});

	describe('getSpApy7d', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			watch();
			await settled();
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

	describe('getAvgInterestRate', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			watch();
			await settled();
		});

		it('returns the branch average borrow rate as a percentage', () => {
			// The dashboard once divided interest_accrual_1y by debt_pending,
			// which is pending interest rather than debt: 400000 / 64 showed
			// "625000.0% avg" for a 3.4% branch.
			expect(liquityStats.getAvgInterestRate('ETH')).toBeCloseTo(3.4, 10);
			expect(liquityStats.getAvgInterestRate('WSTETH')).toBeCloseTo(2.52, 10);
		});

		it('returns null when the API omits the average', () => {
			// RETH has no interest_rate_avg in the mock
			expect(liquityStats.getAvgInterestRate('RETH')).toBeNull();
		});

		it('returns null when stats not loaded', async () => {
			await unload();
			expect(liquityStats.getAvgInterestRate('ETH')).toBeNull();
		});
	});

	describe('getPrice', () => {
		beforeEach(async () => {
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockApiResponse)
			});
			watch();
			await settled();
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

		it('returns null when stats not loaded', async () => {
			await unload();
			expect(liquityStats.getPrice('ETH')).toBeNull();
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

			watch();
			await settled();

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

			watch();
			await settled();

			expect(liquityStats.stats?.boldYield).toEqual([]);
			expect(liquityStats.stats?.sBOLD).toBeNull();
			expect(liquityStats.stats?.yBOLD).toBeNull();
		});
	});
});
