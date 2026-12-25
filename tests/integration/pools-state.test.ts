import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS, SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();
// The branch debts come from the read the safety-mode and stats state objects share
const mockReadFigures = vi.fn();

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: (...args: unknown[]) => mockReadContracts(...args)
}));

vi.mock('#lib/internals/troves/branchFigures.js', () => ({
	readBranchFigures: () => mockReadFigures()
}));

// What the Safety Mode and shutdown state objects hold of each branch, which
// says whether redemptions go to it: every branch at a ratio of 200% and
// running, until a test says otherwise
const RUNNING = { totalColl: 2n, totalDebt: 1n, price: 10n ** 18n, ccr: 15n * 10n ** 17n };
let branchTotals: Record<number, typeof RUNNING | null>;
let branchShutdown: Record<number, { isShutdown: boolean } | undefined>;
vi.mock('#lib/state/protocol/safetyMode.svelte.js', () => ({
	safetyMode: { getBranchTotals: (branchId: number) => branchTotals[branchId] ?? null }
}));
vi.mock('#lib/state/protocol/shutdown.svelte.js', () => ({
	shutdown: { getBranchStatus: (branchId: number) => branchShutdown[branchId] }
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

// Sample pool data in 18 decimal format
const ETH_DEPOSITS = 1_000_000n * 10n ** 18n; // 1M BOLD
const WSTETH_DEPOSITS = 2_000_000n * 10n ** 18n; // 2M BOLD
const RETH_DEPOSITS = 500_000n * 10n ** 18n; // 500K BOLD

/** One branch's pool: deposits and the branch's debt */
type Pool = [deposits: bigint, debt?: bigint];

const success = (result: bigint) => ({ result, status: 'success' as const });
const failure = (message: string) => ({
	result: undefined,
	status: 'failure' as const,
	error: new Error(message)
});

/** The multicall's answer: each branch's deposits in turn */
function poolResults(...pools: Pool[]) {
	return pools.map(([deposits]) => success(deposits));
}

/** What the shared read says: each branch's debt, null where its read failed */
function figuresOf(...pools: Pool[]) {
	return Object.fromEntries(
		pools.map(([, debt], branchId) => [
			branchId,
			{ coll: 0n, debt: debt === undefined ? 0n : debt, ccr: 0n, activeTroves: 0n }
		])
	);
}

/** Answers every read with these pools (one for each branch; one pool for all three) */
function serve(...pools: Pool[]) {
	const all = pools.length === 1 ? [pools[0]!, pools[0]!, pools[0]!] : pools;
	mockReadContracts.mockResolvedValue(poolResults(...all));
	mockReadFigures.mockResolvedValue(figuresOf(...all));
}

// The stops of what a test kept fresh, ended after it
const stops: (() => void)[] = [];

/** A page shows them from now on: showing them is what reads them */
async function watch(stateObject: { readonly pools: unknown }) {
	const { show } = await import('#lib/web3state/testing.svelte.js');
	const stop = show(() => stateObject.pools);
	stops.push(stop);
	// Its calls go out once the head they are made at is known
	await vi.advanceTimersByTimeAsync(0);
	return stop;
}

/** The next read while a page shows them: the pools are read again every five blocks */
const nextRead = () => vi.advanceTimersByTimeAsync(SLOW_REFRESH_MS);

describe('pools', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
		branchTotals = { 0: RUNNING, 1: RUNNING, 2: RUNNING };
		branchShutdown = {
			0: { isShutdown: false },
			1: { isShutdown: false },
			2: { isShutdown: false }
		};
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with empty pools', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			expect(pools.pools).toEqual([]);
		});

		it('starts with correct loading/error state', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			expect(pools.loading).toBe(false);
			expect(pools.error).toBe(null);
		});
	});

	describe('reading', () => {
		it('fetches the pool stats of all 3 branches in one multicall', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([ETH_DEPOSITS], [WSTETH_DEPOSITS], [RETH_DEPOSITS]);

			await watch(pools);
			await settled();

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(pools.pools).toHaveLength(3);
		});

		it('correctly parses pool data for each branch', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([ETH_DEPOSITS], [WSTETH_DEPOSITS], [RETH_DEPOSITS]);

			await watch(pools);
			await settled();

			// Check ETH pool
			const ethPool = pools.pools.find((p) => p.symbol === 'ETH');
			expect(ethPool).toBeDefined();
			expect(ethPool?.branchId).toBe(0);
			expect(ethPool?.totalDeposits).toBe(ETH_DEPOSITS);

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
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([0n]);

			await watch(pools);
			await settled();

			// The deposits of each branch's own pool, and nothing else
			const call = mockReadContracts.mock.calls[0]![1];
			expect(
				call.contracts.map((c: { address: string; functionName: string }) => [
					c.address,
					c.functionName
				])
			).toEqual([
				['0x0StabilityPool', 'getTotalBoldDeposits'],
				['0x1StabilityPool', 'getTotalBoldDeposits'],
				['0x2StabilityPool', 'getTotalBoldDeposits']
			]);
			expect(call.allowFailure).toBe(true);
		});

		it("takes each branch's debt from the shared branch read, not from a call of its own", async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1n, 11n], [2n, 22n], [3n, 33n]);

			await watch(pools);
			await settled();

			expect(mockReadFigures).toHaveBeenCalledTimes(1);
			expect(pools.pools.map((p) => p.branchDebt)).toEqual([11n, 22n, 33n]);
		});

		// A slow poll landing after a newer one reverted the stats. A newer
		// ask shares the read in progress, so there is no second answer to
		// land first
		it('shares the read in progress with a newer ask', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1n]);
			await watch(pools);
			await settled();
			mockReadContracts.mockReset();

			const pending: (() => void)[] = [];
			mockReadContracts.mockImplementation(
				() =>
					new Promise((resolve) =>
						pending.push(() => resolve(poolResults([ETH_DEPOSITS], [1n], [1n])))
					)
			);
			await nextRead();
			await nextRead();
			await vi.waitFor(() => expect(pending).toHaveLength(1));
			pending.forEach((release) => release());
			await settled();

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(pools.getPool('ETH')?.totalDeposits).toBe(ETH_DEPOSITS);
		});

		it('sets loading state during fetch', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockReadContracts.mockReturnValueOnce(firstPromise);
			serve([0n]);

			await watch(pools);
			expect(pools.loading).toBe(true);

			resolveFirst!(poolResults([0n], [0n], [0n]));
			await settled();

			expect(pools.loading).toBe(false);
		});

		it('handles errors gracefully', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			mockReadContracts.mockRejectedValueOnce(new Error('RPC error'));

			await watch(pools);
			await settled();

			expect(pools.error).toBeInstanceOf(Error);
			expect(pools.error?.message).toBe('RPC error');
			expect(pools.loading).toBe(false);
		});

		// A failed read became 0n, which showed an empty pool
		it('reports a partial failure and keeps the last good stats', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([ETH_DEPOSITS]);
			await watch(pools);
			await settled();

			mockReadContracts.mockResolvedValueOnce([
				failure('Failed'),
				...poolResults([WSTETH_DEPOSITS], [RETH_DEPOSITS])
			]);
			await nextRead();
			await settled();

			expect(pools.error?.message).toBe('Failed to read ETH pool stats');
			expect(pools.getPool('ETH')?.totalDeposits).toBe(ETH_DEPOSITS);
		});

		it('clears previous error on successful fetch', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			// First fetch fails
			mockReadContracts.mockRejectedValueOnce(new Error('Network error'));
			await watch(pools);
			await settled();
			expect(pools.error).not.toBe(null);

			// Second fetch succeeds
			serve([0n]);
			await nextRead();
			await settled();

			expect(pools.error).toBe(null);
		});

		it('wraps non-Error exceptions', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			mockReadContracts.mockRejectedValueOnce('string error');

			await watch(pools);
			await settled();

			expect(pools.error).toBeInstanceOf(Error);
			expect(pools.error?.message).toBe('Failed to fetch pool stats');
		});
	});

	describe('previewChange', () => {
		const position = { deposit: 1000n * 10n ** 18n, yieldGain: 3n * 10n ** 18n };

		it("measures a change against the pool's own total, the unpaid yield folded in", async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([100_000n * 10n ** 18n, 1n]);
			await watch(pools);
			await settled();

			// 1,000 of 100,000, then 1,503 of 100,503
			expect(
				pools.previewChange('ETH', position, { kind: 'deposit', amount: 500n * 10n ** 18n })
			).toEqual({
				share: 10n ** 16n,
				newDeposit: 1503n * 10n ** 18n,
				newShare: (1503n * 10n ** 18n * 10n ** 18n) / (100_503n * 10n ** 18n)
			});
		});

		it('takes the pool of the symbol it is asked about', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([100_000n * 10n ** 18n, 1n], [50_000n * 10n ** 18n, 1n], [1n, 1n]);
			await watch(pools);
			await settled();

			const change = { kind: 'deposit', amount: 0n } as const;
			expect(pools.previewChange('ETH', position, change)?.share).toBe(10n ** 16n);
			expect(pools.previewChange('WSTETH', position, change)?.share).toBe(2n * 10n ** 16n);
		});

		it("says nothing while the pool's total isn't known", async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			expect(pools.previewChange('ETH', position, { kind: 'deposit', amount: 1n })).toBeNull();
		});
	});

	describe('derived: shieldedBranches', () => {
		it('marks a branch shielded when SP deposits exceed branch debt', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1000n, 900n], [500n, 600n], [0n, 100n]); // RETH: not

			await watch(pools);
			await settled();

			expect(pools.shieldedBranches.map((p) => p.symbol)).toEqual(['ETH']);
			expect(pools.isBranchShielded('ETH')).toBe(true);
			expect(pools.isBranchShielded('WSTETH')).toBe(false);
		});

		it('treats deposits equal to debt as shielded (inclusive, upstream parity)', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([700n, 700n], [0n, 1n], [0n, 1n]);

			await watch(pools);
			await settled();

			expect(pools.isBranchShielded('ETH')).toBe(true);
		});

		it('never shields a branch whose debt read failed', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([0n, 0n], [0n, 1n], [0n, 1n]);
			// The shared read says null where a branch's debt could not be read
			mockReadFigures.mockResolvedValue({
				...figuresOf([0n, 0n], [0n, 1n], [0n, 1n]),
				0: { coll: 0n, debt: null, ccr: 0n, activeTroves: 0n }
			});

			await watch(pools);
			await settled();

			// 0n deposits >= 0n debt would false-flag; a failed read loads no stats
			expect(pools.getPool('ETH')).toBeUndefined();
			expect(pools.isBranchShielded('ETH')).toBe(false);
			expect(pools.error?.message).toBe('Failed to read ETH pool stats');
		});

		it('is empty before any fetch', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			expect(pools.shieldedBranches).toEqual([]);
		});

		// The contract splits a redemption by branch debt once no branch it goes
		// to has debt its pool does not cover: the banner told every borrower
		// they were shielded
		it('shields no branch when every pool covers its debt', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1000n, 900n], [700n, 600n], [100n, 100n]);

			await watch(pools);
			await settled();

			expect(pools.shieldedBranches).toEqual([]);
			expect(pools.isBranchShielded('ETH')).toBe(false);
		});

		it('shields no branch when the only one with uncovered debt is shut down', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1000n, 900n], [700n, 600n], [0n, 100n]);
			branchShutdown[2] = { isShutdown: true };

			await watch(pools);
			await settled();

			expect(pools.shieldedBranches).toEqual([]);
		});

		it('shields no branch when the only one with uncovered debt is under its shutdown ratio', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1000n, 900n], [700n, 600n], [0n, 100n]);
			// 119% on an LST branch, whose shutdown ratio is 120%
			branchTotals[2] = { ...RUNNING, totalColl: 119n, totalDebt: 100n };

			await watch(pools);
			await settled();

			expect(pools.shieldedBranches).toEqual([]);
		});

		// Unknown promises nothing, and is no reason to promise another branch
		it('promises nothing of a branch whose ratio or shutdown is not known', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			serve([1000n, 900n], [500n, 600n], [0n, 100n]);
			branchTotals[0] = null;

			await watch(pools);
			await settled();
			expect(pools.shieldedBranches).toEqual([]);

			branchTotals[0] = RUNNING;
			branchShutdown[1] = undefined;
			branchShutdown[2] = undefined;
			expect(pools.shieldedBranches).toEqual([]);

			branchShutdown[2] = { isShutdown: false };
			expect(pools.shieldedBranches.map((p) => p.symbol)).toEqual(['ETH']);
		});
	});

	describe('getPool', () => {
		it('returns pool for existing symbol', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([ETH_DEPOSITS], [WSTETH_DEPOSITS], [RETH_DEPOSITS]);

			await watch(pools);
			await settled();

			const wstethPool = pools.getPool('WSTETH');
			expect(wstethPool).toBeDefined();
			expect(wstethPool?.symbol).toBe('WSTETH');
			expect(wstethPool?.totalDeposits).toBe(WSTETH_DEPOSITS);
		});

		it('returns undefined before fetch', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			const pool = pools.getPool('ETH');
			expect(pool).toBeUndefined();
		});
	});

	describe('while a page shows them', () => {
		it('fetches pool stats immediately on start', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([ETH_DEPOSITS]);

			await watch(pools);

			// Reads at once, all branches in one multicall
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		// No form acts on them, so they are read every five blocks
		it('reads the pool stats again every five blocks, and not before', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([0n]);

			await watch(pools);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS - 1);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);

			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS);
			expect(mockReadContracts).toHaveBeenCalledTimes(3);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([0n]);

			const cleanup = await watch(pools);

			// Initial fetch
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Cleanup
			cleanup();

			// Advance time
			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS);

			// Should NOT have fetched again
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});
	});

	describe('edge cases', () => {
		it('handles zero deposits', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([0n]);

			await watch(pools);
			await settled();

			expect(pools.pools[0]!.totalDeposits).toBe(0n);
		});

		it('handles very large deposit amounts', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			// 1 billion BOLD
			const hugeDeposits = 1_000_000_000n * 10n ** 18n;
			serve([hugeDeposits]);

			await watch(pools);
			await settled();

			expect(pools.pools[0]!.totalDeposits).toBe(hugeDeposits);
		});

		it('updates pools correctly on subsequent fetches', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			// First fetch
			serve([ETH_DEPOSITS]);
			await watch(pools);
			await settled();
			expect(pools.pools[0]!.totalDeposits).toBe(ETH_DEPOSITS);

			// Second fetch with new values
			const newDeposits = 2_000_000n * 10n ** 18n;
			serve([newDeposits]);
			await nextRead();
			await settled();

			expect(pools.pools[0]!.totalDeposits).toBe(newDeposits);
		});

		it('maintains correct branch order', async () => {
			const { pools } = await import('#lib/state/earn/pools.svelte.js');

			serve([100n], [200n], [300n]);

			await watch(pools);
			await settled();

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
			const { pools } = await import('#lib/state/earn/pools.svelte.js');
			const { invalidate } = await import('#lib/web3state/index.js');
			serve([ETH_DEPOSITS]);
			await watch(pools);
			await settled();

			const after = 3_000_000n * 10n ** 18n;
			serve([after]);
			await invalidate(['branches']);

			expect(pools.getPool('ETH')?.totalDeposits).toBe(after);
		});

		it('reads nothing before the first read', async () => {
			await import('#lib/state/earn/pools.svelte.js');
			const { invalidate } = await import('#lib/web3state/index.js');

			await invalidate(['branches']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});
});
