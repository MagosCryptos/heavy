import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { branchReads } from '../mocks/branchReads.js';
import { settled } from '../mocks/settled.js';

// Mock the graphql client
const mockGraphqlRequest = vi.fn();

vi.mock('#lib/internals/graphql/index.js', () => ({
	graphQuery: (...args: unknown[]) => mockGraphqlRequest(...args)
}));

// Mock readContracts: active-trove counts and branch debts come from the chain
// (SortedTroves.getSize, TroveManager.getEntireBranchDebt) rather than from
// counting and summing subgraph rows.
const mockReadContracts = vi.fn();

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: (...args: unknown[]) => mockReadContracts(...args)
}));

vi.mock('#lib/internals/web3/index.js', () => ({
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

describe('protocolStats', () => {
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
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			expect(protocolStats.stats).toBe(null);
		});

		it('starts with correct loading/error state', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			expect(protocolStats.bracketsReading).toBe(false);
			expect(protocolStats.bracketsError).toBe(null);
		});
	});

	describe('refresh', () => {
		it('fetches all data in parallel', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			// One brackets page (short, so no second page). Trove counts are an
			// on-chain multicall, not a query.
			expect(mockGraphqlRequest).toHaveBeenCalledTimes(1);
		});

		it('sets stats after successful fetch', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.stats).not.toBe(null);
			expect(protocolStats.stats?.branches).toHaveLength(3);
		});

		it("takes each branch's debt from the chain, not from the brackets", async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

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
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			const ethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'ETH');
			expect(ethBranch?.activeTroves).toBe(5);

			const wstethBranch = protocolStats.stats?.branches.find(
				(b) => b.collateralSymbol === 'WSTETH'
			);
			expect(wstethBranch?.activeTroves).toBe(3);

			const rethBranch = protocolStats.stats?.branches.find((b) => b.collateralSymbol === 'RETH');
			expect(rethBranch?.activeTroves).toBe(2);
		});

		it('calculates totalDebt across all branches', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			// 1.502M + 2.003M + 750.5K = 4.2555M BOLD
			expect(protocolStats.stats?.totalDebt).toBe(4_255_500n * E18);
		});

		it('calculates totalActiveTroves across all branches', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			// 5 + 3 + 2 = 10 troves
			expect(protocolStats.stats?.totalActiveTroves).toBe(10);
		});

		it('sets loading state during fetch', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockGraphqlRequest.mockReturnValueOnce(firstPromise);

			protocolStats.refresh();
			expect(protocolStats.bracketsReading).toBe(true);

			resolveFirst!(mockInterestBracketsResponse);
			await settled();

			expect(protocolStats.bracketsReading).toBe(false);
		});

		it('handles errors gracefully', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			protocolStats.refresh();
			await settled();

			expect(protocolStats.bracketsError).toBeInstanceOf(Error);
			expect(protocolStats.bracketsError?.message).toBe('Subgraph error');
			expect(protocolStats.bracketsReading).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockRejectedValueOnce('string error');

			protocolStats.refresh();
			await settled();

			expect(protocolStats.bracketsError).toBeInstanceOf(Error);
			expect(protocolStats.bracketsError?.message).toBe(
				'Failed to read the interest-rate brackets'
			);
		});

		it('clears error on successful fetch', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			// First fetch fails
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Failed'));
			protocolStats.refresh();
			await settled();
			expect(protocolStats.bracketsError).not.toBe(null);

			// Second fetch succeeds
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			protocolStats.refresh();
			await settled();

			expect(protocolStats.bracketsError).toBe(null);
		});
	});

	describe('edge cases', () => {
		it('handles empty interest rate brackets', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			const emptyBracketsResponse = { interestRateBrackets: [] };

			mockGraphqlRequest.mockResolvedValueOnce(emptyBracketsResponse);

			protocolStats.refresh();
			await settled();

			// The chain's debt does not come from the brackets, which only
			// place a rate within the branch's debt
			expect(protocolStats.stats?.totalDebt).toBe(4_255_500n * E18);
			expect(protocolStats.getDebtInFront(0, 5n * 10n ** 16n)).toEqual({
				debtInFront: 0n,
				branchTotalDebt: 0n
			});
		});

		it('handles empty trove counts', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockReadContracts.mockImplementation(chainReads([0n, 0n, 0n]));

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.stats?.totalActiveTroves).toBe(0);
			expect(protocolStats.stats?.branches[0]!.activeTroves).toBe(0);
		});

		it('handles very large debt values', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockReadContracts.mockImplementation(
				chainReads([5n, 3n, 2n], [BigInt('999999999999999999999999999999'), 0n, 0n]) // ~1e30
			);
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.stats?.totalDebt).toBe(BigInt('999999999999999999999999999999'));
		});

		it('updates stats correctly on subsequent fetches', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			// First fetch
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();
			const firstTotalDebt = protocolStats.stats?.totalDebt;

			// Second fetch with different data: the chain now says 5M BOLD
			mockReadContracts.mockImplementation(chainReads([5n, 3n, 2n], [5_000_000n * E18, 0n, 0n]));
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.stats?.totalDebt).not.toBe(firstTotalDebt);
			expect(protocolStats.stats?.totalDebt).toBe(5_000_000n * 10n ** 18n);
		});

		it('maintains correct branch order', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.stats?.branches[0]!.collateralSymbol).toBe('ETH');
			expect(protocolStats.stats?.branches[0]!.collateralIndex).toBe(0);
			expect(protocolStats.stats?.branches[1]!.collateralSymbol).toBe('WSTETH');
			expect(protocolStats.stats?.branches[1]!.collateralIndex).toBe(1);
			expect(protocolStats.stats?.branches[2]!.collateralSymbol).toBe('RETH');
			expect(protocolStats.stats?.branches[2]!.collateralIndex).toBe(2);
		});

		it('handles rapid successive fetches', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);

			protocolStats.refresh();
			protocolStats.refresh();
			protocolStats.refresh();
			await settled();

			expect(protocolStats.bracketsReading).toBe(false);
			expect(protocolStats.bracketsError).toBe(null);
		});
	});

	describe('stats derivation', () => {
		// The brackets and the chain's figures are read apart: a subgraph
		// answer without brackets leaves the dashboard its debt and counts
		it("keeps the chain's figures when the subgraph answers without brackets", async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(null);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.hasBrackets).toBe(false);
			expect(protocolStats.bracketsError?.message).toBe(
				'Subgraph returned no interestRateBrackets array'
			);
			expect(protocolStats.stats?.totalDebt).toBe(DEFAULT_DEBTS.reduce((a, b) => a + b, 0n));
			expect(protocolStats.stats?.totalActiveTroves).toBe(10);
		});
	});

	describe('getAverageInterestRate', () => {
		it('returns null before brackets load', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			expect(protocolStats.getAverageInterestRate(0)).toBe(null);
		});

		it('returns the debt-weighted mean rate as a percent', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			protocolStats.refresh();
			await settled();

			// ETH: (0.05*1M + 0.07*500K) / 1.5M = 0.056667 -> 5.6667%
			expect(protocolStats.getAverageInterestRate(0)).toBeCloseTo(5.6667, 3);
			// WSTETH: single bracket at 6%.
			expect(protocolStats.getAverageInterestRate(1)).toBeCloseTo(6.0, 5);
			// RETH: single bracket at 5.5%.
			expect(protocolStats.getAverageInterestRate(2)).toBeCloseTo(5.5, 5);
		});
	});

	describe('getRateChartData', () => {
		it('returns null before brackets load', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			expect(protocolStats.getRateChartData(0)).toBe(null);
		});

		it('returns the branch brackets ascending by rate (percent)', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			protocolStats.refresh();
			await settled();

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
		it('is false before the brackets are read, and true once they are', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			expect(protocolStats.hasBrackets).toBe(false);

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			protocolStats.refresh();
			await settled();
			expect(protocolStats.hasBrackets).toBe(true);
		});
	});

	describe('getDebtInFront', () => {
		it('returns null before brackets load', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			expect(protocolStats.getDebtInFront(0, 5n * 10n ** 16n)).toBe(null);
		});

		it('sums debt in lower-rate brackets and the branch total', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			protocolStats.refresh();
			await settled();

			// ETH brackets: 5% -> 1M, 7% -> 500K. A trove at 6% sits behind the 5% bracket only.
			const result = protocolStats.getDebtInFront(0, 6n * 10n ** 16n);
			expect(result?.debtInFront).toBe(1_000_000n * 10n ** 18n);
			expect(result?.branchTotalDebt).toBe(1_500_000n * 10n ** 18n);
			// and WSTETH's brackets, not ETH's, for branch 1
			expect(protocolStats.getDebtInFront(1, 10n * 10n ** 16n)?.debtInFront).toBe(
				2_000_000n * 10n ** 18n
			);
		});
	});

	describe('branch debts', () => {
		it("reads each branch's entire debt from TroveManager, interest included", async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			const call = mockReadContracts.mock.calls[0]![1];
			// The read is shared with the safety-mode state object (troves/branchFigures.ts)
			const perBranch = ['getEntireBranchColl', 'getEntireBranchDebt', 'CCR', 'getSize'];
			expect(call.contracts.map((c: { functionName: string }) => c.functionName)).toEqual([
				...perBranch,
				...perBranch,
				...perBranch
			]);
			expect(call.contracts.map((c: { address: string }) => c.address)).toEqual(
				['0x0', '0x1', '0x2'].flatMap((branch) => [
					`${branch}TroveManager`,
					`${branch}TroveManager`,
					`${branch}TroveManager`,
					`${branch}SortedTroves`
				])
			);
		});

		// The rate distribution and the debt in front are the subgraph's;
		// only the displayed totals come from the chain
		it('still places a rate among the brackets', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.getDebtInFront(0, 6n * 10n ** 16n)?.branchTotalDebt).toBe(
				1_500_000n * E18
			);
		});

		// A debt that couldn't be read is not a debt of 0, and a total over it is
		// not a total
		it('leaves a branch whose debt could not be read unknown, without failing the fetch', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockReadContracts.mockImplementation(
				chainReads([5n, 3n, 2n], [1_502_000n * E18, new Error('rpc down'), 750_500n * E18])
			);
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.bracketsError).toBe(null);
			expect(protocolStats.stats?.branches.map((b) => b.totalDebt)).toEqual([
				1_502_000n * E18,
				null,
				750_500n * E18
			]);
			expect(protocolStats.stats?.totalDebt).toBe(null);
			// The counts are unaffected
			expect(protocolStats.stats?.totalActiveTroves).toBe(10);
		});
	});

	describe('trove counts', () => {
		// TroveManager.getTroveIdsCount keeps a trove redeemed into a zombie: 188
		// shown against 134 active on 2026-11-27. The sorted list drops it.
		it("counts each branch's active troves from SortedTroves, not TroveIds, which holds the zombies", async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			const call = mockReadContracts.mock.calls[0]![1] as {
				contracts: { address: string; functionName: string }[];
			};
			for (const branch of [0, 1, 2]) {
				expect(call.contracts).toContainEqual(
					expect.objectContaining({ address: `0x${branch}SortedTroves`, functionName: 'getSize' })
				);
			}
			expect(call.contracts.map((c) => c.functionName)).not.toContain('getTroveIdsCount');
			expect(protocolStats.stats?.totalActiveTroves).toBe(10);
		});

		it('reports counts far above the old 1000-row query cap', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockReadContracts.mockImplementation(chainReads([4231n, 1180n, 640n]));
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.stats?.branches[0]!.activeTroves).toBe(4231);
			expect(protocolStats.stats?.totalActiveTroves).toBe(6051);
		});

		// A count that couldn't be read is not a count of 0, and a total over it
		// is not a total
		it('leaves a branch whose count could not be read unknown, without failing the fetch', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');

			mockReadContracts.mockImplementation(chainReads([10n, new Error('rpc down'), 5n]));
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);

			protocolStats.refresh();
			await settled();

			expect(protocolStats.bracketsError).toBe(null);
			expect(protocolStats.stats?.branches.map((b) => b.activeTroves)).toEqual([10, null, 5]);
			expect(protocolStats.stats?.totalActiveTroves).toBe(null);
			// The rest of the stats are unaffected
			expect(protocolStats.stats?.totalDebt).toBeGreaterThan(0n);
		});
	});

	describe('invalidation', () => {
		it('reads the stats again when a transaction changes the branches, while a page shows them', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			const { invalidate } = await import('#lib/web3state/index.js');
			const { show } = await import('#lib/web3state/testing.svelte.js');
			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			const leave = show(() => protocolStats.stats);
			await settled();

			mockReadContracts.mockImplementation(chainReads([5n, 3n, 2n], [5_000_000n * E18, 0n, 0n]));
			mockGraphqlRequest.mockResolvedValueOnce(mockInterestBracketsResponse);
			await invalidate(['branches']);

			expect(protocolStats.stats?.totalDebt).toBe(5_000_000n * E18);
			leave();
		});

		// The subgraph's, page by page: read as a page comes to show them
		it('reads the brackets once while a page shows them, however many blocks pass', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			const { show } = await import('#lib/web3state/testing.svelte.js');
			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);
			const leave = show(() => protocolStats.hasBrackets);
			await settled();
			const queries = mockGraphqlRequest.mock.calls.length;
			expect(queries).toBeGreaterThan(0);

			await vi.advanceTimersByTimeAsync(3 * SLOW_REFRESH_MS);

			expect(mockGraphqlRequest.mock.calls.length).toBe(queries);
			leave();
		});

		// The subgraph's, page by page: for a transaction that changes a branch
		it('reads the brackets again after a transaction that changes the branches, and after no other', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			const { invalidate } = await import('#lib/web3state/index.js');
			const { show } = await import('#lib/web3state/testing.svelte.js');
			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);
			const leave = show(() => protocolStats.hasBrackets);
			await settled();
			const queries = mockGraphqlRequest.mock.calls.length;
			expect(queries).toBeGreaterThan(0);

			await invalidate(['stake', 'balances', 'legacy']);
			await settled();
			expect(mockGraphqlRequest.mock.calls.length).toBe(queries);

			await invalidate(['branches']);
			await settled();
			expect(mockGraphqlRequest.mock.calls.length).toBeGreaterThan(queries);
			leave();
		});

		it('does not read the brackets again for the next page that shows them within five blocks', async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			const { show } = await import('#lib/web3state/testing.svelte.js');
			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);
			show(() => protocolStats.hasBrackets)();
			await settled();
			const queries = mockGraphqlRequest.mock.calls.length;
			expect(queries).toBeGreaterThan(0);

			await vi.advanceTimersByTimeAsync(SLOW_REFRESH_MS - 1000);
			const leave = show(() => protocolStats.hasBrackets);
			await settled();
			expect(mockGraphqlRequest.mock.calls.length).toBe(queries);
			leave();

			// And reads them for one that comes later
			await vi.advanceTimersByTimeAsync(SLOW_REFRESH_MS);
			const leaveLater = show(() => protocolStats.hasBrackets);
			await settled();
			expect(mockGraphqlRequest.mock.calls.length).toBeGreaterThan(queries);
			leaveLater();
		});

		// No form acts on them: every five blocks, as the pools are
		it("reads the chain's figures again every five blocks while a page shows them, and not each block", async () => {
			const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
			const { show } = await import('#lib/web3state/testing.svelte.js');
			mockGraphqlRequest.mockResolvedValue(mockInterestBracketsResponse);
			const leave = show(() => protocolStats.stats);
			await settled();
			const reads = mockReadContracts.mock.calls.length;

			await vi.advanceTimersByTimeAsync(SLOW_REFRESH_MS - 1);
			expect(mockReadContracts.mock.calls.length).toBe(reads);
			mockReadContracts.mockImplementation(chainReads([5n, 3n, 2n], [5_000_000n * E18, 0n, 0n]));
			await vi.advanceTimersByTimeAsync(1);

			expect(mockReadContracts.mock.calls.length).toBe(reads + 1);
			expect(protocolStats.stats?.totalDebt).toBe(5_000_000n * E18);
			leave();
		});

		it('reads nothing while no page shows the stats', async () => {
			await import('#lib/state/protocol/stats.svelte.js');
			const { invalidate } = await import('#lib/web3state/index.js');

			await invalidate(['branches']);

			expect(mockReadContracts).not.toHaveBeenCalled();
			expect(mockGraphqlRequest).not.toHaveBeenCalled();
		});
	});
});
