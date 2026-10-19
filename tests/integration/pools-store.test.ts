import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();
// The branch debts come from the read the safety-mode and stats stores share
const mockReadFigures = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

vi.mock('#lib/stores/branchFigures.js', () => ({
	readBranchFigures: () => mockReadFigures()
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

// Sample pool data in 18 decimal format
const ETH_DEPOSITS = 1_000_000n * 10n ** 18n; // 1M BOLD
const ETH_COLL = 500n * 10n ** 18n; // 500 ETH
const WSTETH_DEPOSITS = 2_000_000n * 10n ** 18n; // 2M BOLD
const WSTETH_COLL = 600n * 10n ** 18n; // 600 WSTETH
const RETH_DEPOSITS = 500_000n * 10n ** 18n; // 500K BOLD
const RETH_COLL = 150n * 10n ** 18n; // 150 RETH

/** One branch's pool: deposits, collateral and the branch's debt */
type Pool = [deposits: bigint, coll: bigint, debt?: bigint];

const success = (result: bigint) => ({ result, status: 'success' as const });
const failure = (message: string) => ({
	result: undefined,
	status: 'failure' as const,
	error: new Error(message)
});

/** The multicall's answer: deposits then collateral, for each branch in turn */
function poolResults(...pools: Pool[]) {
	return pools.flatMap(([deposits, coll]) => [success(deposits), success(coll)]);
}

/** What the shared read says: each branch's debt, null where its read failed */
function figuresOf(...pools: Pool[]) {
	return Object.fromEntries(
		pools.map(([, , debt], branchId) => [
			branchId,
			{ coll: 0n, debt: debt === undefined ? 0n : debt, ccr: 0n, troveCount: 0n }
		])
	);
}

/** Answers every read with these pools (one for each branch; one pool for all three) */
function serve(...pools: Pool[]) {
	const all = pools.length === 1 ? [pools[0]!, pools[0]!, pools[0]!] : pools;
	mockReadContracts.mockResolvedValue(poolResults(...all));
	mockReadFigures.mockResolvedValue(figuresOf(...all));
}

describe('PoolsStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with empty pools', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			expect(pools.pools).toEqual([]);
		});

		it('starts with correct loading/error state', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			expect(pools.loading).toBe(false);
			expect(pools.error).toBe(null);
			expect(pools.lastUpdated).toBe(null);
		});

		it('has zero totalTvl initially', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			expect(pools.totalTvl).toBe(0n);
		});

		it('has formatted totalTvl as "0" initially', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			expect(pools.formattedTotalTvl).toBe('0');
		});
	});

	describe('fetchPoolStats', () => {
		it('fetches the pool stats of all 3 branches in one multicall', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL], [WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL]);

			await pools.fetchPoolStats();

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(pools.pools).toHaveLength(3);
		});

		it('correctly parses pool data for each branch', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL], [WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL]);

			await pools.fetchPoolStats();

			// Check ETH pool
			const ethPool = pools.pools.find((p) => p.symbol === 'ETH');
			expect(ethPool).toBeDefined();
			expect(ethPool?.branchId).toBe(0);
			expect(ethPool?.totalDeposits).toBe(ETH_DEPOSITS);
			expect(ethPool?.collBalance).toBe(ETH_COLL);

			// Check WSTETH pool
			const wstethPool = pools.pools.find((p) => p.symbol === 'WSTETH');
			expect(wstethPool).toBeDefined();
			expect(wstethPool?.branchId).toBe(1);
			expect(wstethPool?.totalDeposits).toBe(WSTETH_DEPOSITS);

			// Check RETH pool
			const rethPool = pools.pools.find((p) => p.symbol === 'RETH');
			expect(rethPool).toBeDefined();
			expect(rethPool?.branchId).toBe(2);
			expect(rethPool?.totalDeposits).toBe(RETH_DEPOSITS);
		});

		it('calls correct StabilityPool contract functions', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			await pools.fetchPoolStats();

			// Deposits then collateral, branch by branch, each on its own pool
			const call = mockReadContracts.mock.calls[0]![1];
			expect(
				call.contracts.map((c: { address: string; functionName: string }) => [
					c.address,
					c.functionName
				])
			).toEqual([
				['0x0StabilityPool', 'getTotalBoldDeposits'],
				['0x0StabilityPool', 'getCollBalance'],
				['0x1StabilityPool', 'getTotalBoldDeposits'],
				['0x1StabilityPool', 'getCollBalance'],
				['0x2StabilityPool', 'getTotalBoldDeposits'],
				['0x2StabilityPool', 'getCollBalance']
			]);
			expect(call.allowFailure).toBe(true);
		});

		it("takes each branch's debt from the shared branch read, not from a call of its own", async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');
			serve([1n, 0n, 11n], [2n, 0n, 22n], [3n, 0n, 33n]);

			await pools.fetchPoolStats();

			expect(mockReadFigures).toHaveBeenCalledTimes(1);
			expect(pools.pools.map((p) => p.branchDebt)).toEqual([11n, 22n, 33n]);
		});

		// A slow poll landing after a newer one reverted the stats
		it('ignores an earlier poll that lands after a newer one', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			// With nothing held yet, two fetches share one read; once stats are
			// held, a newer fetch replaces the read in progress
			serve([1n, 1n]);
			await pools.fetchPoolStats();
			mockReadContracts.mockReset();

			const pendingFirst: (() => void)[] = [];
			let calls = 0;
			mockReadContracts.mockImplementation(() =>
				++calls <= 1
					? new Promise((resolve) =>
							pendingFirst.push(() => resolve(poolResults([1n, 1n], [1n, 1n], [1n, 1n])))
						)
					: Promise.resolve(poolResults([ETH_DEPOSITS, ETH_COLL], [1n, 1n], [1n, 1n]))
			);

			const first = pools.fetchPoolStats();
			await pools.fetchPoolStats();
			pendingFirst.forEach((release) => release());
			await first;

			expect(pools.getPool('ETH')?.totalDeposits).toBe(ETH_DEPOSITS);
		});

		it('sets loading state during fetch', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockReadContracts.mockReturnValueOnce(firstPromise);
			serve([0n, 0n]);

			const fetchPromise = pools.fetchPoolStats();
			expect(pools.loading).toBe(true);

			resolveFirst!(poolResults([0n, 0n], [0n, 0n], [0n, 0n]));
			await fetchPromise;

			expect(pools.loading).toBe(false);
		});

		it('sets lastUpdated after successful fetch', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			const testDate = new Date('2026-01-03T12:00:00Z');
			vi.setSystemTime(testDate);

			serve([0n, 0n]);

			await pools.fetchPoolStats();

			expect(pools.lastUpdated).toEqual(testDate);
		});

		it('handles errors gracefully', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			mockReadContracts.mockRejectedValueOnce(new Error('RPC error'));

			await pools.fetchPoolStats();

			expect(pools.error).toBeInstanceOf(Error);
			expect(pools.error?.message).toBe('RPC error');
			expect(pools.loading).toBe(false);
		});

		// A failed read became 0n, which showed an empty pool
		it('reports a partial failure and keeps the last good stats', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL]);
			await pools.fetchPoolStats();

			mockReadContracts.mockResolvedValueOnce([
				success(ETH_DEPOSITS),
				failure('Failed'),
				...poolResults([WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL])
			]);
			await pools.fetchPoolStats();

			expect(pools.error?.message).toBe('Failed to read ETH pool stats');
			expect(pools.getPool('ETH')?.collBalance).toBe(ETH_COLL);
		});

		it('clears previous error on successful fetch', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			// First fetch fails
			mockReadContracts.mockRejectedValueOnce(new Error('Network error'));
			await pools.fetchPoolStats();
			expect(pools.error).not.toBe(null);

			// Second fetch succeeds
			serve([0n, 0n]);
			await pools.fetchPoolStats();

			expect(pools.error).toBe(null);
		});

		it('wraps non-Error exceptions', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			mockReadContracts.mockRejectedValueOnce('string error');

			await pools.fetchPoolStats();

			expect(pools.error).toBeInstanceOf(Error);
			expect(pools.error?.message).toBe('Failed to fetch pool stats');
		});
	});

	describe('derived: totalTvl', () => {
		it('sums deposits across all branches', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL], [WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL]);

			await pools.fetchPoolStats();

			// 1M + 2M + 500K = 3.5M BOLD
			const expectedTotal = ETH_DEPOSITS + WSTETH_DEPOSITS + RETH_DEPOSITS;
			expect(pools.totalTvl).toBe(expectedTotal);
		});

		it('returns 0n when no pools', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			expect(pools.totalTvl).toBe(0n);
		});
	});

	describe('derived: formattedTotalTvl', () => {
		it('formats total TVL with locale string', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL], [WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL]);

			await pools.fetchPoolStats();

			// Total is 3.5M BOLD - should be formatted
			expect(pools.formattedTotalTvl).toMatch(/3[,.]?500[,.]?000/);
		});

		it('returns "0" when no pools', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			expect(pools.formattedTotalTvl).toBe('0');
		});
	});

	describe('derived: shieldedBranches', () => {
		it('marks a branch shielded when SP deposits exceed branch debt', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');
			serve([1000n, 0n, 900n], [500n, 0n, 600n], [0n, 0n, 100n]); // RETH: not

			await pools.fetchPoolStats();

			expect(pools.shieldedBranches.map((p) => p.symbol)).toEqual(['ETH']);
			expect(pools.isBranchShielded('ETH')).toBe(true);
			expect(pools.isBranchShielded('WSTETH')).toBe(false);
		});

		it('treats deposits equal to debt as shielded (inclusive, upstream parity)', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');
			serve([700n, 0n, 700n], [0n, 0n, 1n], [0n, 0n, 1n]);

			await pools.fetchPoolStats();

			expect(pools.isBranchShielded('ETH')).toBe(true);
		});

		it('never shields a branch whose debt read failed', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');
			serve([0n, 0n, 0n], [0n, 0n, 1n], [0n, 0n, 1n]);
			// The shared read says null where a branch's debt could not be read
			mockReadFigures.mockResolvedValue({
				...figuresOf([0n, 0n, 0n], [0n, 0n, 1n], [0n, 0n, 1n]),
				0: { coll: 0n, debt: null, ccr: 0n, troveCount: 0n }
			});

			await pools.fetchPoolStats();

			// 0n deposits >= 0n debt would false-flag; a failed read loads no stats
			expect(pools.getPool('ETH')).toBeUndefined();
			expect(pools.isBranchShielded('ETH')).toBe(false);
			expect(pools.error?.message).toBe('Failed to read ETH pool stats');
		});

		it('is empty before any fetch', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');
			expect(pools.shieldedBranches).toEqual([]);
		});
	});

	describe('getPool', () => {
		it('returns pool for existing symbol', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL], [WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL]);

			await pools.fetchPoolStats();

			const wstethPool = pools.getPool('WSTETH');
			expect(wstethPool).toBeDefined();
			expect(wstethPool?.symbol).toBe('WSTETH');
			expect(wstethPool?.totalDeposits).toBe(WSTETH_DEPOSITS);
		});

		it('returns undefined before fetch', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			const pool = pools.getPool('ETH');
			expect(pool).toBeUndefined();
		});
	});

	describe('getFormattedTvl', () => {
		it('returns formatted TVL for pool', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL], [WSTETH_DEPOSITS, WSTETH_COLL], [RETH_DEPOSITS, RETH_COLL]);

			await pools.fetchPoolStats();

			const formatted = pools.getFormattedTvl('ETH');
			// 1M BOLD formatted
			expect(formatted).toMatch(/1[,.]?000[,.]?000/);
		});

		it('returns "0" for unfetched pool', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			const formatted = pools.getFormattedTvl('ETH');
			expect(formatted).toBe('0');
		});

		it('returns "0" for pool with zero deposits', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			await pools.fetchPoolStats();

			const formatted = pools.getFormattedTvl('ETH');
			expect(formatted).toBe('0');
		});
	});

	describe('startAutoRefresh', () => {
		it('fetches pool stats immediately on start', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([ETH_DEPOSITS, ETH_COLL]);

			pools.startAutoRefresh(60000);

			// Reads at once, all branches in one multicall
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		it('fetches pool stats at specified interval', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			pools.startAutoRefresh(60000);

			// Initial fetch
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance time by 60 seconds
			await vi.advanceTimersByTimeAsync(60000);

			// Should have fetched again
			expect(mockReadContracts).toHaveBeenCalledTimes(2);

			// Advance another 60 seconds
			await vi.advanceTimersByTimeAsync(60000);

			expect(mockReadContracts).toHaveBeenCalledTimes(3);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			const cleanup = pools.startAutoRefresh(60000);

			// Initial fetch
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Cleanup
			cleanup();

			// Advance time
			await vi.advanceTimersByTimeAsync(60000);

			// Should NOT have fetched again
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		it('uses default interval when not specified', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			pools.startAutoRefresh(); // Default 60000ms

			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance by 59 seconds - should not trigger
			await vi.advanceTimersByTimeAsync(59000);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance 1 more second - should trigger
			await vi.advanceTimersByTimeAsync(1000);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);
		});

		it('supports custom interval', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			pools.startAutoRefresh(30000); // 30 seconds

			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance by 30 seconds
			await vi.advanceTimersByTimeAsync(30000);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);
		});
	});

	describe('edge cases', () => {
		it('handles zero deposits and collateral', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([0n, 0n]);

			await pools.fetchPoolStats();

			expect(pools.pools[0]!.totalDeposits).toBe(0n);
			expect(pools.pools[0]!.collBalance).toBe(0n);
			expect(pools.totalTvl).toBe(0n);
		});

		it('handles very large deposit amounts', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			// 1 billion BOLD
			const hugeDeposits = 1_000_000_000n * 10n ** 18n;
			serve([hugeDeposits, 0n]);

			await pools.fetchPoolStats();

			expect(pools.pools[0]!.totalDeposits).toBe(hugeDeposits);
		});

		it('updates pools correctly on subsequent fetches', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			// First fetch
			serve([ETH_DEPOSITS, ETH_COLL]);
			await pools.fetchPoolStats();
			expect(pools.pools[0]!.totalDeposits).toBe(ETH_DEPOSITS);

			// Second fetch with new values
			const newDeposits = 2_000_000n * 10n ** 18n;
			serve([newDeposits, 0n]);
			await pools.fetchPoolStats();

			expect(pools.pools[0]!.totalDeposits).toBe(newDeposits);
		});

		it('maintains correct branch order', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');

			serve([100n, 0n], [200n, 0n], [300n, 0n]);

			await pools.fetchPoolStats();

			expect(pools.pools[0]!.symbol).toBe('ETH');
			expect(pools.pools[0]!.totalDeposits).toBe(100n);
			expect(pools.pools[1]!.symbol).toBe('WSTETH');
			expect(pools.pools[1]!.totalDeposits).toBe(200n);
			expect(pools.pools[2]!.symbol).toBe('RETH');
			expect(pools.pools[2]!.totalDeposits).toBe(300n);
		});
	});

	describe('invalidation', () => {
		it('reads the pools again when a transaction changes the branches', async () => {
			const { pools } = await import('#lib/stores/pools.svelte.js');
			const { invalidate } = await import('#lib/utils/invalidation.js');
			serve([ETH_DEPOSITS, ETH_COLL]);
			await pools.fetchPoolStats();

			const after = 3_000_000n * 10n ** 18n;
			serve([after, ETH_COLL]);
			await invalidate(['branches']);

			expect(pools.getPool('ETH')?.totalDeposits).toBe(after);
		});

		it('reads nothing before the first read', async () => {
			await import('#lib/stores/pools.svelte.js');
			const { invalidate } = await import('#lib/utils/invalidation.js');

			await invalidate(['branches']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});
});
