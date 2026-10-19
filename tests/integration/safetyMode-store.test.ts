import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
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

// Mock prices store (getRawPrice returns 18-dec bigint per symbol). Tests can
// mutate mockPrices to simulate a missing price. Defaults to $1 = 1e18.
const { mockPrices } = vi.hoisted(() => ({
	mockPrices: {
		ETH: 10n ** 18n,
		WSTETH: 10n ** 18n,
		RETH: 10n ** 18n
	} as Record<string, bigint | undefined>
}));
vi.mock('#lib/stores/prices.svelte.js', () => ({
	prices: {
		getRawPrice: (symbol: string) => mockPrices[symbol]
	}
}));

const ONE_E18 = 10n ** 18n;
const ETH_CCR_RAW = 15n * 10n ** 17n; // 1.5e18 (150%)
const LST_CCR_RAW = 16n * 10n ** 17n; // 1.6e18 (160%)

// TCR values in 18-decimal format
const TCR_HEALTHY_ETH = BigInt(2e18); // 200% - well above 150% CCR
const TCR_HEALTHY_WSTETH = BigInt(1.8e18); // 180% - above 160% CCR
const TCR_HEALTHY_RETH = BigInt(1.7e18); // 170% - above 160% CCR
const TCR_BELOW_CCR_ETH = BigInt(1.4e18); // 140% - below 150% CCR (safety mode)
const TCR_BELOW_CCR_WSTETH = BigInt(1.55e18); // 155% - below 160% CCR (safety mode)
const TCR_AT_EDGE_RETH = BigInt(1.6e18); // 160% - exactly at CCR (not in safety mode)

// The store reads [getEntireBranchColl, getEntireBranchDebt, CCR, getTroveIdsCount]
// per branch (stores/branchFigures.ts, shared with the protocol stats) and
// computes TCR = coll * price / debt. To hit a target TCR we set
// coll = targetTcr, debt = 1e18, and price = 1e18 (from the prices mock), which
// yields TCR == targetTcr; each branch supplies its own CCR read.
const READS_PER_BRANCH = 4;

function branchReadsOf(coll: bigint, debt: bigint, ccr: bigint) {
	const ok = (result: bigint) => ({ result, status: 'success' as const });
	return [ok(coll), ok(debt), ok(ccr), ok(0n)];
}

function createMockTcrResults(
	ethTcr: bigint,
	wstethTcr: bigint,
	rethTcr: bigint
): { result: bigint; status: 'success' }[] {
	return [
		...branchReadsOf(ethTcr, ONE_E18, ETH_CCR_RAW),
		...branchReadsOf(wstethTcr, ONE_E18, LST_CCR_RAW),
		...branchReadsOf(rethTcr, ONE_E18, LST_CCR_RAW)
	];
}

describe('SafetyModeStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
		// Reset prices to the $1 default in case a test simulated a missing price.
		mockPrices.ETH = ONE_E18;
		mockPrices.WSTETH = ONE_E18;
		mockPrices.RETH = ONE_E18;
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with empty branch statuses', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			expect(safetyMode.branchStatuses).toEqual([]);
		});

		it('starts with correct loading/error state', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			expect(safetyMode.loading).toBe(false);
			expect(safetyMode.error).toBe(null);
			expect(safetyMode.lastUpdated).toBe(null);
		});

		it('has isAnySafetyMode as false initially', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			expect(safetyMode.isAnySafetyMode).toBe(false);
		});

		it('has empty branchesInSafetyMode initially', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});

		it('has empty branchNamesInSafetyMode initially', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			expect(safetyMode.branchNamesInSafetyMode).toBe('');
		});
	});

	describe('fetchSafetyStatus', () => {
		it('keeps the raw totals, CCR and price each ratio came from', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');
			mockPrices.WSTETH = 3000n * ONE_E18;

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			// Projections need the figures themselves, not the rounded float TCR
			expect(safetyMode.getBranchTotals(1)).toEqual({
				totalColl: TCR_HEALTHY_WSTETH,
				totalDebt: ONE_E18,
				price: 3000n * ONE_E18,
				ccr: LST_CCR_RAW
			});
			expect(safetyMode.getBranchTotals(0)?.ccr).toBe(ETH_CCR_RAW);
		});

		it('has no totals for a branch it has never read', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');
			mockPrices.RETH = undefined;

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.getBranchTotals(2)).toBeNull();
		});

		it('fetches TCR for all 3 branches', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(safetyMode.branchStatuses).toHaveLength(3);
		});

		it('correctly parses TCR values from 18-decimal', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBeCloseTo(2.0, 2); // 200%

			const wstethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'WSTETH');
			expect(wstethStatus?.tcr).toBeCloseTo(1.8, 2); // 180%

			const rethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'RETH');
			expect(rethStatus?.tcr).toBeCloseTo(1.7, 2); // 170%
		});

		it('sets correct CCR for each branch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.ccr).toBe(1.5); // ETH CCR = 150%

			const wstethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'WSTETH');
			expect(wstethStatus?.ccr).toBe(1.6); // WSTETH CCR = 160%

			const rethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'RETH');
			expect(rethStatus?.ccr).toBe(1.6); // RETH CCR = 160%
		});

		it('detects branch below CCR (safety mode)', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// ETH below CCR (140% < 150%)
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.isBelowCcr).toBe(true);

			const wstethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'WSTETH');
			expect(wstethStatus?.isBelowCcr).toBe(false);
		});

		it('handles branch at exact CCR (not in safety mode)', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// RETH exactly at 160% CCR
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_AT_EDGE_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const rethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'RETH');
			expect(rethStatus?.isBelowCcr).toBe(false); // At CCR, not below
		});

		// A slow poll landing after a newer one flipped the banner back. A newer
		// fetch shares the read in progress (stores/branchFigures.ts), so there
		// is no second answer to land first
		it('shares the read in progress with a newer fetch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();

			let releaseFirst!: (value: unknown) => void;
			mockReadContracts
				.mockReturnValueOnce(new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValue(
					createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
				);

			const first = safetyMode.fetchSafetyStatus();
			const second = safetyMode.fetchSafetyStatus();
			releaseFirst(createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH));
			await Promise.all([first, second]);

			expect(mockReadContracts).toHaveBeenCalledTimes(2);
			expect(safetyMode.isBranchInSafetyMode(0)).toBe(true);
		});

		it('sets loading state during fetch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			mockReadContracts.mockReturnValueOnce(promise);

			const fetchPromise = safetyMode.fetchSafetyStatus();
			expect(safetyMode.loading).toBe(true);

			resolveRequest!(createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH));
			await fetchPromise;

			expect(safetyMode.loading).toBe(false);
		});

		it('sets lastUpdated after successful fetch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			const testDate = new Date('2026-01-03T12:00:00Z');
			vi.setSystemTime(testDate);

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.lastUpdated).toEqual(testDate);
		});

		it('handles errors gracefully', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockRejectedValueOnce(new Error('RPC error'));

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.error).toBeInstanceOf(Error);
			expect(safetyMode.error?.message).toBe('RPC error');
			expect(safetyMode.loading).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockRejectedValueOnce('string error');

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.error).toBeInstanceOf(Error);
			expect(safetyMode.error?.message).toBe('Failed to fetch safety status');
		});

		it('clears error on successful fetch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// First fetch fails
			mockReadContracts.mockRejectedValueOnce(new Error('Failed'));
			await safetyMode.fetchSafetyStatus();
			expect(safetyMode.error).not.toBe(null);

			// Second fetch succeeds
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.error).toBe(null);
		});

		it('handles partial contract failures', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			const fail = () => ({
				result: undefined,
				status: 'failure' as const,
				error: new Error('Failed')
			});
			// ETH's reads succeed; WSTETH's and RETH's fail entirely.
			mockReadContracts.mockResolvedValueOnce([
				...branchReadsOf(TCR_HEALTHY_ETH, ONE_E18, ETH_CCR_RAW),
				...Array.from({ length: 2 * READS_PER_BRANCH }, fail)
			]);

			await safetyMode.fetchSafetyStatus();

			// Should only have the successful branch
			expect(safetyMode.branchStatuses).toHaveLength(1);
			expect(safetyMode.branchStatuses[0]!.symbol).toBe('ETH');
		});

		it('calls the TCR-input reads for each branch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const callArgs = mockReadContracts.mock.calls[0]![1];
			// 4 reads per branch × 3 branches.
			expect(callArgs.contracts).toHaveLength(12);
			expect(callArgs.contracts[0].functionName).toBe('getEntireBranchColl');
			expect(callArgs.contracts[1].functionName).toBe('getEntireBranchDebt');
			expect(callArgs.contracts[2].functionName).toBe('CCR');
			expect(callArgs.contracts[3].functionName).toBe('getTroveIdsCount');
			expect(callArgs.allowFailure).toBe(true);
		});
	});

	describe('derived: isAnySafetyMode', () => {
		it('returns false when no branches are in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isAnySafetyMode).toBe(false);
		});

		it('returns true when one branch is in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isAnySafetyMode).toBe(true);
		});

		it('returns true when multiple branches are in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_BELOW_CCR_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isAnySafetyMode).toBe(true);
		});
	});

	describe('derived: branchesInSafetyMode', () => {
		it('returns empty array when no branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});

		it('returns only branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// ETH and WSTETH below CCR, RETH healthy
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_BELOW_CCR_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchesInSafetyMode).toHaveLength(2);
			expect(safetyMode.branchesInSafetyMode.map((b) => b.symbol)).toContain('ETH');
			expect(safetyMode.branchesInSafetyMode.map((b) => b.symbol)).toContain('WSTETH');
		});

		it('includes full status data for branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const ethInSafety = safetyMode.branchesInSafetyMode[0];
			expect(ethInSafety!.branchId).toBe(0);
			expect(ethInSafety!.symbol).toBe('ETH');
			expect(ethInSafety!.tcr).toBeCloseTo(1.4, 2);
			expect(ethInSafety!.ccr).toBe(1.5);
			expect(ethInSafety!.isBelowCcr).toBe(true);
		});
	});

	describe('derived: branchNamesInSafetyMode', () => {
		it('returns empty string when no branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchNamesInSafetyMode).toBe('');
		});

		it('returns single branch name', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchNamesInSafetyMode).toBe('ETH');
		});

		it('returns comma-separated branch names', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_BELOW_CCR_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchNamesInSafetyMode).toBe('ETH, WSTETH');
		});

		it('returns all three branch names when all in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// All branches below CCR
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_BELOW_CCR_WSTETH, TCR_BELOW_CCR_WSTETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchNamesInSafetyMode).toBe('ETH, WSTETH, RETH');
		});
	});

	describe('getBranchStatus', () => {
		it('returns status for existing branch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.getBranchStatus(0);
			expect(ethStatus).toBeDefined();
			expect(ethStatus?.symbol).toBe('ETH');
			expect(ethStatus?.branchId).toBe(0);
		});

		it('returns undefined before fetch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			const status = safetyMode.getBranchStatus(0);
			expect(status).toBeUndefined();
		});

		it('returns undefined for non-existent branch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const status = safetyMode.getBranchStatus(99 as 0);
			expect(status).toBeUndefined();
		});
	});

	describe('isBranchInSafetyMode', () => {
		it('returns true for branch in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isBranchInSafetyMode(0)).toBe(true);
		});

		it('returns false for healthy branch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isBranchInSafetyMode(0)).toBe(false);
			expect(safetyMode.isBranchInSafetyMode(1)).toBe(false);
			expect(safetyMode.isBranchInSafetyMode(2)).toBe(false);
		});

		it('returns false before fetch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			expect(safetyMode.isBranchInSafetyMode(0)).toBe(false);
		});

		it('returns false for unknown branch', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isBranchInSafetyMode(99 as 0)).toBe(false);
		});
	});

	describe('startAutoRefresh', () => {
		it('fetches safety status immediately on start', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			safetyMode.startAutoRefresh(30000);

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		// A branch without a price is skipped, and prices load after the first
		// fetch, so the banner stayed off until the next 30 s tick
		it('checks again as soon as prices first load', async () => {
			const { createReactiveState } = await import('../mocks/reactiveState.svelte.js');
			const loaded = createReactiveState<Record<string, bigint | undefined>>({
				ETH: undefined,
				WSTETH: undefined,
				RETH: undefined
			});
			vi.doMock('#lib/stores/prices.svelte.js', () => ({
				prices: { getRawPrice: (symbol: string) => loaded[symbol] }
			}));
			try {
				const { flushSync } = await import('svelte');
				const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

				mockReadContracts.mockResolvedValue(
					createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
				);
				const stop = safetyMode.startAutoRefresh(30000);
				await vi.advanceTimersByTimeAsync(0);
				expect(safetyMode.isAnySafetyMode).toBe(false);

				loaded.ETH = ONE_E18;
				flushSync();
				await vi.advanceTimersByTimeAsync(0);

				expect(mockReadContracts).toHaveBeenCalledTimes(2);
				expect(safetyMode.isBranchInSafetyMode(0)).toBe(true);
				stop();
			} finally {
				// The file-wide mock, for the tests after this one
				vi.doMock('#lib/stores/prices.svelte.js', () => ({
					prices: { getRawPrice: (symbol: string) => mockPrices[symbol] }
				}));
			}
		});

		it('fetches at specified interval', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			safetyMode.startAutoRefresh(30000);

			// Initial fetch
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance by 30 seconds
			await vi.advanceTimersByTimeAsync(30000);

			expect(mockReadContracts).toHaveBeenCalledTimes(2);

			// Advance another 30 seconds
			await vi.advanceTimersByTimeAsync(30000);

			expect(mockReadContracts).toHaveBeenCalledTimes(3);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			const cleanup = safetyMode.startAutoRefresh(30000);

			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			cleanup();

			// Advance time
			await vi.advanceTimersByTimeAsync(30000);

			// Should NOT have fetched again
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		it('uses default interval when not specified', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			safetyMode.startAutoRefresh(); // Default 30000ms

			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance by 29 seconds - should not trigger
			await vi.advanceTimersByTimeAsync(29000);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			// Advance 1 more second - should trigger
			await vi.advanceTimersByTimeAsync(1000);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);
		});

		it('supports custom interval', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			safetyMode.startAutoRefresh(10000); // 10 seconds

			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(10000);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);
		});
	});

	describe('edge cases', () => {
		it('handles TCR of exactly 0', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(0n, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBe(0);
			expect(ethStatus?.isBelowCcr).toBe(true);
		});

		it('handles very high TCR values', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			const highTcr = BigInt(100e18); // 10000%
			mockReadContracts.mockResolvedValueOnce(createMockTcrResults(highTcr, highTcr, highTcr));

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBe(100);
			expect(ethStatus?.isBelowCcr).toBe(false);
		});

		it('treats zero debt as an infinite ratio (not in safety mode)', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				...branchReadsOf(TCR_HEALTHY_ETH, 0n, ETH_CCR_RAW), // ETH: zero debt
				...branchReadsOf(TCR_HEALTHY_WSTETH, ONE_E18, LST_CCR_RAW),
				...branchReadsOf(TCR_HEALTHY_RETH, ONE_E18, LST_CCR_RAW)
			]);

			await safetyMode.fetchSafetyStatus();

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBe(Infinity);
			expect(ethStatus?.isBelowCcr).toBe(false);
		});

		it('omits a branch (no prior) when its price is unavailable', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockPrices.ETH = undefined; // price not yet loaded for ETH
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			// No prior ETH status + no price => ETH omitted; the other two parse.
			expect(safetyMode.getBranchStatus(0)).toBeUndefined();
			expect(safetyMode.branchStatuses).toHaveLength(2);
			expect(safetyMode.isAnySafetyMode).toBe(false);
		});

		// A branch already in safety mode must not read as healthy because one
		// of its calls failed, or its price has not come back
		it('keeps a branch’s last status when a later read of it fails (fail-closed)', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();
			expect(safetyMode.isBranchInSafetyMode(0)).toBe(true);

			const fail = () => ({ result: undefined, status: 'failure' as const, error: new Error('x') });
			mockReadContracts.mockResolvedValueOnce([
				...Array.from({ length: READS_PER_BRANCH }, fail),
				...branchReadsOf(TCR_HEALTHY_WSTETH, ONE_E18, LST_CCR_RAW),
				...branchReadsOf(TCR_HEALTHY_RETH, ONE_E18, LST_CCR_RAW)
			]);
			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isBranchInSafetyMode(0)).toBe(true);
			expect(safetyMode.branchStatuses).toHaveLength(3);
		});

		it('handles rapid successive fetches', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			const promises = [
				safetyMode.fetchSafetyStatus(),
				safetyMode.fetchSafetyStatus(),
				safetyMode.fetchSafetyStatus()
			];

			await Promise.all(promises);

			expect(safetyMode.loading).toBe(false);
			expect(safetyMode.error).toBe(null);
		});

		it('updates statuses correctly on subsequent fetches', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// First fetch - all healthy
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();
			expect(safetyMode.isAnySafetyMode).toBe(false);

			// Second fetch - ETH enters safety mode
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isAnySafetyMode).toBe(true);
			expect(safetyMode.branchNamesInSafetyMode).toBe('ETH');
		});

		it('handles transition from safety mode to healthy', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			// First fetch - ETH in safety mode
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();
			expect(safetyMode.isAnySafetyMode).toBe(true);

			// Second fetch - all healthy again
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.isAnySafetyMode).toBe(false);
			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});

		it('maintains correct branch order', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await safetyMode.fetchSafetyStatus();

			expect(safetyMode.branchStatuses[0]!.symbol).toBe('ETH');
			expect(safetyMode.branchStatuses[0]!.branchId).toBe(0);
			expect(safetyMode.branchStatuses[1]!.symbol).toBe('WSTETH');
			expect(safetyMode.branchStatuses[1]!.branchId).toBe(1);
			expect(safetyMode.branchStatuses[2]!.symbol).toBe('RETH');
			expect(safetyMode.branchStatuses[2]!.branchId).toBe(2);
		});
	});

	describe('invalidation', () => {
		it('reads the TCR again when a transaction changes the branches', async () => {
			const { safetyMode } = await import('#lib/stores/safetyMode.svelte.js');
			const { invalidate } = await import('#lib/utils/invalidation.js');
			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await safetyMode.fetchSafetyStatus();
			expect(safetyMode.isBranchInSafetyMode(0)).toBe(false);

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await invalidate(['branches']);

			expect(safetyMode.isBranchInSafetyMode(0)).toBe(true);
		});

		it('reads nothing before the first read', async () => {
			await import('#lib/stores/safetyMode.svelte.js');
			const { invalidate } = await import('#lib/utils/invalidation.js');

			await invalidate(['branches']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});
});
