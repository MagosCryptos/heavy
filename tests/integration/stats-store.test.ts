import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { branchReads } from '../mocks/branchReads.js';

// Mock the graphql client
const mockGraphqlRequest = vi.fn();

vi.mock('#lib/graphql/index.js', () => ({
	graphQuery: (...args: unknown[]) => mockGraphqlRequest(...args)
}));

// Mock readContracts: trove counts and branch debts come from TroveManager on
// chain (getTroveIdsCount, getEntireBranchDebt) rather than from counting and
// summing subgraph rows.
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

vi.mock('#lib/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		abi: [],
		address: `0x${branchId}${contractName}` as `0x${string}`
	}))
}));

const E18 = 10n ** 18n;

/** The multicall's answer for the three branches' counts and debts */
function chainReads(
	counts: readonly (bigint | Error)[],
	debts: readonly (bigint | Error)[] = DEFAULT_DEBTS
) {
	return branchReads({ counts, debts });
}

// Mock sample data
const mockInterestBracketsResponse = {
	interestRateBrackets: [
		// ETH brackets
		{
			id: '0:50000000000000000',
			collateral: { collIndex: 0 },
			rate: '50000000000000000',
			totalDebt: '1000000000000000000000000'
		}, // 1M BOLD
		{
			id: '0:70000000000000000',
			collateral: { collIndex: 0 },
			rate: '70000000000000000',
			totalDebt: '500000000000000000000000'
		}, // 500K BOLD
		// WSTETH brackets
		{
			id: '1:60000000000000000',
			collateral: { collIndex: 1 },
			rate: '60000000000000000',
			totalDebt: '2000000000000000000000000'
		}, // 2M BOLD
		// RETH brackets
		{
			id: '2:55000000000000000',
			collateral: { collIndex: 2 },
			rate: '55000000000000000',
			totalDebt: '750000000000000000000000'
		} // 750K BOLD
	]
};

// 5 ETH, 3 WSTETH, 2 RETH open troves
const DEFAULT_TROVE_COUNTS = { eth: 5n, wsteth: 3n, reth: 2n };

// The chain's entire debt per branch: a little above what the brackets sum to
// (1.5M, 2M and 750K), which leave out the interest accrued since each trove
// last changed
const DEFAULT_DEBTS = [1_502_000n * E18, 2_003_000n * E18, 750_500n * E18] as const;

const mockCollateralsResponse = {
	collaterals: [
		{ id: '0', collIndex: 0, minCollRatio: '1100000000000000000' }, // 110%
		{ id: '1', collIndex: 1, minCollRatio: '1200000000000000000' }, // 120%
		{ id: '2', collIndex: 2, minCollRatio: '1200000000000000000' } // 120%
	]
};

describe('ProtocolStatsStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
		mockReadContracts.mockImplementation(
			chainReads([DEFAULT_TROVE_COUNTS.eth, DEFAULT_TROVE_COUNTS.wsteth, DEFAULT_TROVE_COUNTS.reth])
		);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with null stats', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			expect(protocolStats.stats).toBe(null);
		});

		it('starts with correct loading/error state', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			expect(protocolStats.loading).toBe(false);
			expect(protocolStats.error).toBe(null);
			expect(protocolStats.lastUpdated).toBe(null);
		});

		it('has null formattedTotalDebt initially', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			expect(protocolStats.formattedTotalDebt).toBe(null);
		});
	});

	describe('fetchStats', () => {
		it('fetches all data in parallel', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// One brackets page (short, so no second page) + collaterals. Trove
			// counts are an on-chain multicall, not a query.
			expect(mockGraphqlRequest).toHaveBeenCalledTimes(2);
		});

		it('sets stats after successful fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.stats).not.toBe(null);
			expect(protocolStats.stats?.branches).toHaveLength(3);
		});

		it("takes each branch's debt from the chain, not from the brackets", async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// The brackets sum to 1.5M, 2M and 750K BOLD; the chain adds interest
			const ethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'ETH');
			expect(ethBranch?.totalDebt).toBe(1_502_000n * E18);

			const wstethBranch = protocolStats.stats?.branches.find(
				(b) => b.collateralSymbol === 'WSTETH'
			);
			expect(wstethBranch?.totalDebt).toBe(2_003_000n * E18);

			const rethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'RETH');
			expect(rethBranch?.totalDebt).toBe(750_500n * E18);
		});

		it('correctly counts active troves per branch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			const ethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'ETH');
			expect(ethBranch?.activeTroves).toBe(5);

			const wstethBranch = protocolStats.stats?.branches.find(
				(b) => b.collateralSymbol === 'WSTETH'
			);
			expect(wstethBranch?.activeTroves).toBe(3);

			const rethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'RETH');
			expect(rethBranch?.activeTroves).toBe(2);
		});

		it('correctly parses minCollRatio', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			const ethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'ETH');
			expect(ethBranch?.minCollRatio).toBe(110);

			const wstethBranch = protocolStats.stats?.branches.find(
				(b) => b.collateralSymbol === 'WSTETH'
			);
			expect(wstethBranch?.minCollRatio).toBe(120);
		});

		it('calculates totalDebt across all branches', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// 1.502M + 2.003M + 750.5K = 4.2555M BOLD
			expect(protocolStats.stats?.totalDebt).toBe(4_255_500n * E18);
		});

		it('calculates totalActiveTroves across all branches', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// 5 + 3 + 2 = 10 troves
			expect(protocolStats.stats?.totalActiveTroves).toBe(10);
		});

		it('sets loading state during fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockGraphqlRequest.mockReturnValueOnce(firstPromise);
			mockGraphqlRequest.mockResolvedValueOnce(mockCollateralsResponse);

			const fetchPromise = protocolStats.fetchStats();
			expect(protocolStats.loading).toBe(true);

			resolveFirst!(mockInterestBracketsResponse);
			await fetchPromise;

			expect(protocolStats.loading).toBe(false);
		});

		it('sets lastUpdated after successful fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			const testDate = new Date('2026-01-03T12:00:00Z');
			vi.setSystemTime(testDate);

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.lastUpdated).toEqual(testDate);
		});

		it('handles errors gracefully', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			await protocolStats.fetchStats();

			expect(protocolStats.error).toBeInstanceOf(Error);
			expect(protocolStats.error?.message).toBe('Subgraph error');
			expect(protocolStats.loading).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest.mockRejectedValueOnce('string error');

			await protocolStats.fetchStats();

			expect(protocolStats.error).toBeInstanceOf(Error);
			expect(protocolStats.error?.message).toBe('Failed to fetch protocol stats');
		});

		it('clears error on successful fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			// First fetch fails
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Failed'));
			await protocolStats.fetchStats();
			expect(protocolStats.error).not.toBe(null);

			// Second fetch succeeds
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			expect(protocolStats.error).toBe(null);
		});
	});

	describe('derived: formattedTotalDebt', () => {
		/** Fetch with the chain saying `debts`, and the default brackets */
		async function totalWith(debts: readonly bigint[]) {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');
			mockReadContracts.mockImplementation(chainReads([5n, 3n, 2n], debts));
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();
			return protocolStats.formattedTotalDebt;
		}

		it('formats millions correctly', async () => {
			// 1.502M + 2.003M + 750.5K = 4.2555M BOLD
			expect(await totalWith(DEFAULT_DEBTS)).toBe('4.26M');
		});

		it('formats thousands correctly', async () => {
			expect(await totalWith([500_000n * E18, 0n, 0n])).toBe('500.00K');
		});

		it('formats small amounts correctly', async () => {
			expect(await totalWith([500n * E18, 0n, 0n])).toBe('500.00');
		});

		it('returns null when stats is null', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			expect(protocolStats.formattedTotalDebt).toBe(null);
		});
	});

	describe('getBranchStats', () => {
		it('returns stats for existing branch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			const ethStats = protocolStats.getBranchStats('ETH');
			expect(ethStats).toBeDefined();
			expect(ethStats?.collateralIndex).toBe(0);
			expect(ethStats?.collateralSymbol).toBe('ETH');
		});

		it('returns undefined before fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			const stats = protocolStats.getBranchStats('ETH');
			expect(stats).toBeUndefined();
		});

		it('returns undefined for unknown branch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			const stats = protocolStats.getBranchStats('UNKNOWN');
			expect(stats).toBeUndefined();
		});
	});

	describe('getFormattedBranchDebt', () => {
		it('formats millions correctly', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// WSTETH: 2.003M BOLD on the chain (the brackets say 2M)
			expect(protocolStats.getFormattedBranchDebt('WSTETH')).toBe('2.0M');
		});

		it('formats thousands correctly', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// RETH: 750.5K BOLD on the chain (the brackets say 750K)
			expect(protocolStats.getFormattedBranchDebt('RETH')).toBe('750.5K');
		});

		it('returns dash for unknown branch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.getFormattedBranchDebt('UNKNOWN')).toBe('—');
		});

		it('returns dash before fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			expect(protocolStats.getFormattedBranchDebt('ETH')).toBe('—');
		});
	});

	describe('clear', () => {
		it('clears all data', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();
			expect(protocolStats.stats).not.toBe(null);

			protocolStats.clear();

			expect(protocolStats.stats).toBe(null);
			expect(protocolStats.error).toBe(null);
			expect(protocolStats.lastUpdated).toBe(null);
		});

		it('clears error state', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest.mockRejectedValueOnce(new Error('Error'));
			await protocolStats.fetchStats();
			expect(protocolStats.error).not.toBe(null);

			protocolStats.clear();

			expect(protocolStats.error).toBe(null);
		});
	});

	describe('edge cases', () => {
		it('handles empty interest rate brackets', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			const emptyBracketsResponse = { interestRateBrackets: [] };

			mockGraphqlRequest
				.mockResolvedValueOnce(emptyBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// The chain's debt does not come from the brackets, which only
			// place a rate within the branch's debt
			expect(protocolStats.stats?.totalDebt).toBe(4_255_500n * E18);
			expect(protocolStats.getDebtInFront(0, 5)).toEqual({ debtInFront: 0n, branchTotalDebt: 0n });
		});

		it('handles empty trove counts', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockReadContracts.mockImplementation(chainReads([0n, 0n, 0n]));

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.stats?.totalActiveTroves).toBe(0);
			expect(protocolStats.stats?.branches[0]!.activeTroves).toBe(0);
		});

		it('handles very large debt values', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockReadContracts.mockImplementation(
				chainReads([5n, 3n, 2n], [BigInt('999999999999999999999999999999'), 0n, 0n]) // ~1e30
			);
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.stats?.totalDebt).toBe(BigInt('999999999999999999999999999999'));
		});

		it('handles missing collaterals response gracefully', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			// Return empty collaterals - store should use defaults
			const emptyCollaterals = { collaterals: [] };

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(emptyCollaterals);

			await protocolStats.fetchStats();

			// Should use default minCollRatio values
			expect(protocolStats.stats?.branches[0]!.minCollRatio).toBe(110);
			expect(protocolStats.stats?.branches[1]!.minCollRatio).toBe(120);
		});

		it('updates stats correctly on subsequent fetches', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			// First fetch
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();
			const firstTotalDebt = protocolStats.stats?.totalDebt;

			// Second fetch with different data: the chain now says 5M BOLD
			mockReadContracts.mockImplementation(chainReads([5n, 3n, 2n], [5_000_000n * E18, 0n, 0n]));
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.stats?.totalDebt).not.toBe(firstTotalDebt);
			expect(protocolStats.stats?.totalDebt).toBe(5_000_000n * 10n ** 18n);
		});

		it('maintains correct branch order', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.stats?.branches[0]!.collateralSymbol).toBe('ETH');
			expect(protocolStats.stats?.branches[0]!.collateralIndex).toBe(0);
			expect(protocolStats.stats?.branches[1]!.collateralSymbol).toBe('WSTETH');
			expect(protocolStats.stats?.branches[1]!.collateralIndex).toBe(1);
			expect(protocolStats.stats?.branches[2]!.collateralSymbol).toBe('RETH');
			expect(protocolStats.stats?.branches[2]!.collateralIndex).toBe(2);
		});

		it('handles rapid successive fetches', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			// Every call must get a shape-correct payload: chained
			// mockResolvedValue would hand the collaterals response to the
			// paginated brackets query too. Only the brackets query passes
			// variables (the page cursor), so dispatch on that.
			mockGraphqlRequest.mockImplementation((_query: unknown, variables?: unknown) =>
				Promise.resolve(variables ? mockInterestBracketsResponse : mockCollateralsResponse)
			);

			const promises = [
				protocolStats.fetchStats(),
				protocolStats.fetchStats(),
				protocolStats.fetchStats()
			];

			await Promise.all(promises);

			expect(protocolStats.loading).toBe(false);
			expect(protocolStats.error).toBe(null);
		});
	});

	describe('stats derivation', () => {
		it('returns null when interestBrackets is missing', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			// Only trove counts land, not interestBrackets
			mockGraphqlRequest
				.mockResolvedValueOnce(null) // interestBrackets fails/returns null
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// Stats should be null because interestBrackets is required
			expect(protocolStats.stats).toBe(null);
		});
	});

	describe('getAverageInterestRate', () => {
		it('returns null before brackets load', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');
			expect(protocolStats.getAverageInterestRate(0)).toBe(null);
		});

		it('returns the debt-weighted mean rate as a percent', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// ETH: (0.05*1M + 0.07*500K) / 1.5M = 0.056667 -> 5.6667%
			expect(protocolStats.getAverageInterestRate(0)).toBeCloseTo(5.6667, 3);
			// WSTETH: single bracket at 6%.
			expect(protocolStats.getAverageInterestRate(1)).toBeCloseTo(6.0, 5);
			// RETH: single bracket at 5.5%.
			expect(protocolStats.getAverageInterestRate(2)).toBeCloseTo(5.5, 5);
		});

		it('returns null for a branch with no debt', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// No brackets for branch 5.
			expect(protocolStats.getAverageInterestRate(5)).toBe(null);
		});
	});

	describe('getRateChartData', () => {
		it('returns null before brackets load', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');
			expect(protocolStats.getRateChartData(0)).toBe(null);
		});

		it('returns the branch brackets ascending by rate (percent)', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// ETH has two brackets: 5% (1M) and 7% (500K).
			const eth = protocolStats.getRateChartData(0);
			expect(eth).toEqual([
				{ rate: 5, debt: 1_000_000n * 10n ** 18n },
				{ rate: 7, debt: 500_000n * 10n ** 18n }
			]);
			// A branch with no brackets yields an empty array.
			expect(protocolStats.getRateChartData(5)).toEqual([]);
		});
	});

	describe('hasBrackets', () => {
		it('is true once the brackets are read, and false before and after clear()', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');
			expect(protocolStats.hasBrackets).toBe(false);

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();
			expect(protocolStats.hasBrackets).toBe(true);

			protocolStats.clear();
			expect(protocolStats.hasBrackets).toBe(false);
		});
	});

	describe('getDebtInFront', () => {
		it('returns null before brackets load', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			expect(protocolStats.getDebtInFront(0, 5)).toBe(null);
		});

		it('sums debt in lower-rate brackets and the branch total', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// ETH brackets: 5% -> 1M, 7% -> 500K. A trove at 6% sits behind the 5% bracket only.
			const result = protocolStats.getDebtInFront(0, 6);
			expect(result?.debtInFront).toBe(1_000_000n * 10n ** 18n);
			expect(result?.branchTotalDebt).toBe(1_500_000n * 10n ** 18n);
		});

		it("excludes the trove's own bracket via a strictly-lower comparison", async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// A trove at 5% (its own bracket) has nothing in front of it.
			const result = protocolStats.getDebtInFront(0, 5);
			expect(result?.debtInFront).toBe(0n);
			expect(result?.branchTotalDebt).toBe(1_500_000n * 10n ** 18n);
		});

		it("does not credit the whole of the trove's own bracket to a rate just above it", async () => {
			// Brackets are 0.1% wide and keyed by their floored rate. Comparing
			// against the exact rate makes 5.01% count the entire 5.0% bucket as
			// being in front, including the troves inside it that redeem AFTER
			// this one. On the live ETH branch the biggest bucket is ~31% of
			// branch debt, which is enough to flip the risk badge.
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// 5.01% floors into the 5.0% bracket, which is its own — so nothing
			// is in front, exactly as for a trove at 5.00%.
			expect(protocolStats.getDebtInFront(0, 5.01)?.debtInFront).toBe(0n);
			expect(protocolStats.getDebtInFront(0, 5.09)?.debtInFront).toBe(0n);
		});

		it('keeps a boundary rate in its own bracket', async () => {
			// 5.5 / 0.1 is 54.999… in floating point, so a naive floor would drop
			// a boundary rate a whole bracket and count its own bucket in front.
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			expect(protocolStats.getDebtInFront(0, 5)?.debtInFront).toBe(0n);
			// One full bracket above the 5% bucket still counts it
			expect(protocolStats.getDebtInFront(0, 5.1)?.debtInFront).toBe(1_000_000n * 10n ** 18n);
		});

		it('counts all lower brackets when the rate is above them', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// A trove at 8% sits behind both the 5% and 7% ETH brackets.
			const result = protocolStats.getDebtInFront(0, 8);
			expect(result?.debtInFront).toBe(1_500_000n * 10n ** 18n);
		});

		it('isolates debt to the requested branch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			// WSTETH has a single 6% bracket (2M); ETH's 1.5M must not leak in.
			const result = protocolStats.getDebtInFront(1, 10);
			expect(result?.debtInFront).toBe(2_000_000n * 10n ** 18n);
			expect(result?.branchTotalDebt).toBe(2_000_000n * 10n ** 18n);
		});
	});

	describe('bracket pagination', () => {
		/** A page of N brackets on one branch, ids ascending from `from`. */
		function bracketPage(count: number, from: number) {
			return {
				interestRateBrackets: Array.from({ length: count }, (_, i) => ({
					id: `0:${from + i}`,
					collateral: { collIndex: 0 },
					rate: String((from + i) * 10 ** 15),
					totalDebt: '1000000000000000000' // 1 BOLD each
				}))
			};
		}

		// The brackets pages and the collaterals query interleave (page 2 only
		// fires once page 1 resolves), so dispatch on the cursor rather than on
		// call order. Only the brackets query passes variables.
		function serveBracketPages(...pages: { interestRateBrackets: unknown[] }[]) {
			let next = 0;
			mockGraphqlRequest.mockImplementation((_query: unknown, variables?: unknown) => {
				if (!variables) return Promise.resolve(mockCollateralsResponse);
				return Promise.resolve(pages[next++] ?? { interestRateBrackets: [] });
			});
		}

		it('follows the cursor until a page comes back short', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			// A single first:1000 query silently dropped everything past the cap,
			// which under-reported branch debt and redemption risk with nothing
			// on screen to say numbers were missing.
			serveBracketPages(bracketPage(1000, 0), bracketPage(250, 1000));

			await protocolStats.fetchStats();

			// 1250 brackets of 1 BOLD each, not the 1000 a single page would give
			expect(protocolStats.getDebtInFront(0, 1)?.branchTotalDebt).toBe(1250n * E18);
		});

		it('passes the last id of each page as the next cursor', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			serveBracketPages(bracketPage(1000, 0), bracketPage(3, 1000));

			await protocolStats.fetchStats();

			const cursors = mockGraphqlRequest.mock.calls
				.map(([, variables]) => (variables as { lastId?: string } | undefined)?.lastId)
				.filter((lastId) => lastId !== undefined);
			expect(cursors).toEqual(['', '0:999']);
		});

		it('stops at one page when the first page is short', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// Brackets page + collaterals only — no speculative second page
			expect(mockGraphqlRequest).toHaveBeenCalledTimes(2);
		});

		it('reports a malformed page instead of throwing a TypeError', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValue({});

			await protocolStats.fetchStats();

			expect(protocolStats.error?.message).toContain('interestRateBrackets');
			expect(protocolStats.stats).toBe(null);
		});
	});

	describe('branch debts', () => {
		it("reads each branch's entire debt from TroveManager, interest included", async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			const call = mockReadContracts.mock.calls[0]![1];
			// The read is shared with the safety-mode store (stores/branchFigures.ts)
			const perBranch = ['getEntireBranchColl', 'getEntireBranchDebt', 'CCR', 'getTroveIdsCount'];
			expect(call.contracts.map((c: { functionName: string }) => c.functionName)).toEqual([
				...perBranch,
				...perBranch,
				...perBranch
			]);
			expect(call.contracts.map((c: { address: string }) => c.address)).toEqual(
				['0x0', '0x1', '0x2'].flatMap((branch) => perBranch.map(() => `${branch}TroveManager`))
			);
		});

		// The rate distribution and the debt in front are the subgraph's;
		// only the displayed totals come from the chain
		it('still places a rate among the brackets', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.getDebtInFront(0, 6)?.branchTotalDebt).toBe(1_500_000n * E18);
		});

		// A debt that couldn't be read is not a debt of 0, and a total over it is
		// not a total
		it('leaves a branch whose debt could not be read unknown, without failing the fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockReadContracts.mockImplementation(
				chainReads([5n, 3n, 2n], [1_502_000n * E18, new Error('rpc down'), 750_500n * E18])
			);
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.error).toBe(null);
			expect(protocolStats.stats?.branches.map((b) => b.totalDebt)).toEqual([
				1_502_000n * E18,
				null,
				750_500n * E18
			]);
			expect(protocolStats.stats?.totalDebt).toBe(null);
			expect(protocolStats.formattedTotalDebt).toBe(null);
			expect(protocolStats.getFormattedBranchDebt('WSTETH')).toBe('—');
			// The counts are unaffected
			expect(protocolStats.stats?.totalActiveTroves).toBe(10);
		});
	});

	describe('trove counts', () => {
		it('reads getTroveIdsCount per branch instead of counting subgraph rows', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(mockReadContracts).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					contracts: expect.arrayContaining([
						expect.objectContaining({ functionName: 'getTroveIdsCount' })
					])
				})
			);
		});

		it('reports counts far above the old 1000-row query cap', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockReadContracts.mockImplementation(chainReads([4231n, 1180n, 640n]));
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.stats?.branches[0]!.activeTroves).toBe(4231);
			expect(protocolStats.stats?.totalActiveTroves).toBe(6051);
		});

		// A count that couldn't be read is not a count of 0, and a total over it
		// is not a total
		it('leaves a branch whose count could not be read unknown, without failing the fetch', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');

			mockReadContracts.mockImplementation(chainReads([10n, new Error('rpc down'), 5n]));
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.error).toBe(null);
			expect(protocolStats.stats?.branches.map((b) => b.activeTroves)).toEqual([10, null, 5]);
			expect(protocolStats.stats?.totalActiveTroves).toBe(null);
			// The rest of the stats are unaffected
			expect(protocolStats.stats?.totalDebt).toBeGreaterThan(0n);
		});
	});

	describe('invalidation', () => {
		it('reads the stats again when a transaction changes the branches, once they were read', async () => {
			const { protocolStats } = await import('#lib/stores/stats.svelte.js');
			const { invalidate } = await import('#lib/utils/invalidation.js');
			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await protocolStats.fetchStats();

			mockReadContracts.mockImplementation(chainReads([5n, 3n, 2n], [5_000_000n * E18, 0n, 0n]));
			mockGraphqlRequest
				.mockResolvedValueOnce(mockInterestBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);
			await invalidate(['branches']);

			expect(protocolStats.stats?.totalDebt).toBe(5_000_000n * E18);
		});

		it('reads nothing when the stats were never asked for', async () => {
			await import('#lib/stores/stats.svelte.js');
			const { invalidate } = await import('#lib/utils/invalidation.js');

			await invalidate(['branches']);

			expect(mockReadContracts).not.toHaveBeenCalled();
			expect(mockGraphqlRequest).not.toHaveBeenCalled();
		});
	});
});
