import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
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

// Mock prices store (loadedPrices resolves with an 18-dec bigint per symbol,
// as held once it resolves). Tests can mutate mockPrices to simulate a missing
// price. Defaults to $1 = 1e18. loadedPrices resolves at once unless a test
// makes the prices land later.
const { mockPrices, pricesLoad } = vi.hoisted(() => ({
	mockPrices: {
		ETH: 10n ** 18n,
		WSTETH: 10n ** 18n,
		RETH: 10n ** 18n
	} as Record<string, bigint | undefined>,
	pricesLoad: { wait: () => Promise.resolve() }
}));
vi.mock('#lib/stores/protocol/prices.svelte.js', () => ({
	prices: {
		loadedPrices: async () => {
			await pricesLoad.wait();
			return { ...mockPrices };
		}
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

// The store reads [getEntireBranchColl, getEntireBranchDebt, CCR] and
// SortedTroves.getSize per branch (troves/branchFigures.ts, shared with the protocol stats) and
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

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** Shows them as a page does, until the stop it returns: showing them is what reads them */
async function shown(store: { readonly branchStatuses: unknown }) {
	const { show } = await import('../mocks/show.svelte.js');
	return show(() => store.branchStatuses);
}

/** A page shows them from now on, as a banner does on every page, and their first read lands */
async function watch(store: { readonly branchStatuses: unknown }) {
	stops.push(await shown(store));
	await settled();
}

/** Lets the next block's read land */
async function nextBlock() {
	await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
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
		pricesLoad.wait = () => Promise.resolve();
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with empty branch statuses', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			expect(safetyMode.branchStatuses).toEqual([]);
		});

		it('starts with correct loading/error state', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			expect(safetyMode.loading).toBe(false);
			expect(safetyMode.error).toBe(null);
			expect(safetyMode.lastUpdated).toBe(null);
		});

		it('has empty branchesInSafetyMode initially', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});
	});

	describe('reading the status', () => {
		it('keeps the raw totals, CCR and price each ratio came from', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');
			mockPrices.WSTETH = 3000n * ONE_E18;

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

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
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');
			mockPrices.RETH = undefined;

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			expect(safetyMode.getBranchTotals(2)).toBeNull();
		});

		it('fetches TCR for all 3 branches', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(safetyMode.branchStatuses).toHaveLength(3);
		});

		it('correctly parses TCR values from 18-decimal', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBeCloseTo(2.0, 2); // 200%

			const wstethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'WSTETH');
			expect(wstethStatus?.tcr).toBeCloseTo(1.8, 2); // 180%

			const rethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'RETH');
			expect(rethStatus?.tcr).toBeCloseTo(1.7, 2); // 170%
		});

		it('sets correct CCR for each branch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.ccr).toBe(1.5); // ETH CCR = 150%

			const wstethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'WSTETH');
			expect(wstethStatus?.ccr).toBe(1.6); // WSTETH CCR = 160%

			const rethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'RETH');
			expect(rethStatus?.ccr).toBe(1.6); // RETH CCR = 160%
		});

		it('detects branch below CCR (safety mode)', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			// ETH below CCR (140% < 150%)
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.isBelowCcr).toBe(true);

			const wstethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'WSTETH');
			expect(wstethStatus?.isBelowCcr).toBe(false);
		});

		it('handles branch at exact CCR (not in safety mode)', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			// RETH exactly at 160% CCR
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_AT_EDGE_RETH)
			);

			await watch(safetyMode);

			const rethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'RETH');
			expect(rethStatus?.isBelowCcr).toBe(false); // At CCR, not below
		});

		// A slow poll landing after a newer one flipped the banner back. A newer
		// poll shares the read in progress (troves/branchFigures.ts), so there
		// is no second answer to land first
		it('shares the read in progress with a newer poll', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await watch(safetyMode);

			let releaseFirst!: (value: unknown) => void;
			mockReadContracts
				.mockReturnValueOnce(new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValue(
					createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
				);

			// The next block's read is still out when the one after asks
			await nextBlock();
			await nextBlock();
			releaseFirst(createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH));
			await settled();

			expect(mockReadContracts).toHaveBeenCalledTimes(2);
			expect(safetyMode.getBranchStatus(0)?.isBelowCcr).toBe(true);
		});

		it('sets loading state during fetch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			mockReadContracts.mockReturnValueOnce(promise);

			stops.push(await shown(safetyMode));
			expect(safetyMode.loading).toBe(true);

			resolveRequest!(createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH));
			await settled();

			expect(safetyMode.loading).toBe(false);
		});

		it('sets lastUpdated after successful fetch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			const testDate = new Date('2026-01-03T12:00:00Z');
			vi.setSystemTime(testDate);

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			expect(safetyMode.lastUpdated).toEqual(testDate);
		});

		it('handles errors gracefully', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockRejectedValueOnce(new Error('RPC error'));

			await watch(safetyMode);

			expect(safetyMode.error).toBeInstanceOf(Error);
			expect(safetyMode.error?.message).toBe('RPC error');
			expect(safetyMode.loading).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockRejectedValueOnce('string error');

			await watch(safetyMode);

			expect(safetyMode.error).toBeInstanceOf(Error);
			// The figures' read is shared (troves/branchFigures.ts), and its failure names it
			expect(safetyMode.error?.message).toBe('Failed to read the branch figures');
		});

		it('clears error on successful fetch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			// First fetch fails
			mockReadContracts.mockRejectedValueOnce(new Error('Failed'));
			await watch(safetyMode);
			expect(safetyMode.error).not.toBe(null);

			// Second fetch succeeds
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await nextBlock();

			expect(safetyMode.error).toBe(null);
		});

		it('handles partial contract failures', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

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

			await watch(safetyMode);

			// Should only have the successful branch
			expect(safetyMode.branchStatuses).toHaveLength(1);
			expect(safetyMode.branchStatuses[0]!.symbol).toBe('ETH');
		});

		it('calls the TCR-input reads for each branch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const callArgs = mockReadContracts.mock.calls[0]![1];
			// 4 reads per branch × 3 branches.
			expect(callArgs.contracts).toHaveLength(12);
			expect(callArgs.contracts[0].functionName).toBe('getEntireBranchColl');
			expect(callArgs.contracts[1].functionName).toBe('getEntireBranchDebt');
			expect(callArgs.contracts[2].functionName).toBe('CCR');
			// The active troves, which the protocol stats show
			expect(callArgs.contracts[3].functionName).toBe('getSize');
			expect(callArgs.allowFailure).toBe(true);
		});
	});

	describe('derived: branchesInSafetyMode', () => {
		it('returns empty array when no branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});

		it('returns only branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			// ETH and WSTETH below CCR, RETH healthy
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_BELOW_CCR_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			expect(safetyMode.branchesInSafetyMode).toHaveLength(2);
			expect(safetyMode.branchesInSafetyMode.map((b) => b.symbol)).toContain('ETH');
			expect(safetyMode.branchesInSafetyMode.map((b) => b.symbol)).toContain('WSTETH');
		});

		it('includes full status data for branches in safety mode', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const ethInSafety = safetyMode.branchesInSafetyMode[0];
			expect(ethInSafety!.branchId).toBe(0);
			expect(ethInSafety!.symbol).toBe('ETH');
			expect(ethInSafety!.tcr).toBeCloseTo(1.4, 2);
			expect(ethInSafety!.ccr).toBe(1.5);
			expect(ethInSafety!.isBelowCcr).toBe(true);
		});
	});

	describe('getBranchStatus', () => {
		it('returns status for existing branch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const ethStatus = safetyMode.getBranchStatus(0);
			expect(ethStatus).toBeDefined();
			expect(ethStatus?.symbol).toBe('ETH');
			expect(ethStatus?.branchId).toBe(0);
		});

		it('returns undefined before fetch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			const status = safetyMode.getBranchStatus(0);
			expect(status).toBeUndefined();
		});

		it('returns undefined for non-existent branch', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const status = safetyMode.getBranchStatus(99 as 0);
			expect(status).toBeUndefined();
		});
	});

	describe('while a page shows them', () => {
		it('fetches safety status immediately on start', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			stops.push(await shown(safetyMode));

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		// A branch without a price is skipped, and prices land a moment after
		// the first read, so the banner stayed off until the next one
		it('waits for the prices not read yet before it judges the branches', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');
			mockPrices.ETH = undefined;
			let land!: () => void;
			pricesLoad.wait = () =>
				new Promise<void>((resolve) => {
					land = () => {
						mockPrices.ETH = ONE_E18;
						resolve();
					};
				});
			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			const stop = await shown(safetyMode);
			await settled();
			expect(safetyMode.branchStatuses).toEqual([]);

			land();
			await settled();
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(safetyMode.getBranchStatus(0)?.isBelowCcr).toBe(true);
			stop();
		});

		// It holds back a form's submit; it was read every 30 s, which is no
		// number of blocks
		it('reads the status again once a block, and not before', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			stops.push(await shown(safetyMode));
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(mockReadContracts).toHaveBeenCalledTimes(3);
		});

		it('returns cleanup function that stops auto-refresh', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			const cleanup = await shown(safetyMode);

			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			cleanup();

			// Advance time
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			// Should NOT have fetched again
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});
	});

	describe('edge cases', () => {
		it('handles TCR of exactly 0', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(0n, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBe(0);
			expect(ethStatus?.isBelowCcr).toBe(true);
		});

		it('handles very high TCR values', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			const highTcr = BigInt(100e18); // 10000%
			mockReadContracts.mockResolvedValueOnce(createMockTcrResults(highTcr, highTcr, highTcr));

			await watch(safetyMode);

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBe(100);
			expect(ethStatus?.isBelowCcr).toBe(false);
		});

		it('treats zero debt as an infinite ratio (not in safety mode)', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				...branchReadsOf(TCR_HEALTHY_ETH, 0n, ETH_CCR_RAW), // ETH: zero debt
				...branchReadsOf(TCR_HEALTHY_WSTETH, ONE_E18, LST_CCR_RAW),
				...branchReadsOf(TCR_HEALTHY_RETH, ONE_E18, LST_CCR_RAW)
			]);

			await watch(safetyMode);

			const ethStatus = safetyMode.branchStatuses.find((b) => b.symbol === 'ETH');
			expect(ethStatus?.tcr).toBe(Infinity);
			expect(ethStatus?.isBelowCcr).toBe(false);
		});

		it('omits a branch (no prior) when its price is unavailable', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockPrices.ETH = undefined; // price not yet loaded for ETH
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

			// No prior ETH status + no price => ETH omitted; the other two parse.
			expect(safetyMode.getBranchStatus(0)).toBeUndefined();
			expect(safetyMode.branchStatuses).toHaveLength(2);
			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});

		// A branch already in safety mode must not read as healthy because one
		// of its calls failed, or its price has not come back
		it('keeps a branch’s last status when a later read of it fails (fail-closed)', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await watch(safetyMode);
			expect(safetyMode.getBranchStatus(0)?.isBelowCcr).toBe(true);

			const fail = () => ({ result: undefined, status: 'failure' as const, error: new Error('x') });
			mockReadContracts.mockResolvedValueOnce([
				...Array.from({ length: READS_PER_BRANCH }, fail),
				...branchReadsOf(TCR_HEALTHY_WSTETH, ONE_E18, LST_CCR_RAW),
				...branchReadsOf(TCR_HEALTHY_RETH, ONE_E18, LST_CCR_RAW)
			]);
			await nextBlock();

			expect(safetyMode.getBranchStatus(0)?.isBelowCcr).toBe(true);
			expect(safetyMode.branchStatuses).toHaveLength(3);
		});

		it('handles rapid successive fetches', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			// Three pages show them before the first read lands
			stops.push(await shown(safetyMode), await shown(safetyMode), await shown(safetyMode));
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await settled();

			expect(safetyMode.loading).toBe(false);
			expect(safetyMode.error).toBe(null);
		});

		it('updates statuses correctly on subsequent fetches', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			// First fetch - all healthy
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await watch(safetyMode);
			expect(safetyMode.branchesInSafetyMode).toEqual([]);

			// Second fetch - ETH enters safety mode
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await nextBlock();

			expect(safetyMode.branchesInSafetyMode.map((b) => b.symbol)).toEqual(['ETH']);
		});

		it('handles transition from safety mode to healthy', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			// First fetch - ETH in safety mode
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await watch(safetyMode);
			expect(safetyMode.branchesInSafetyMode.map((b) => b.symbol)).toEqual(['ETH']);

			// Second fetch - all healthy again
			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await nextBlock();

			expect(safetyMode.branchesInSafetyMode).toEqual([]);
		});

		it('maintains correct branch order', async () => {
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);

			await watch(safetyMode);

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
			const { safetyMode } = await import('#lib/stores/protocol/safetyMode.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');
			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_HEALTHY_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await watch(safetyMode);
			expect(safetyMode.getBranchStatus(0)?.isBelowCcr).toBe(false);

			mockReadContracts.mockResolvedValue(
				createMockTcrResults(TCR_BELOW_CCR_ETH, TCR_HEALTHY_WSTETH, TCR_HEALTHY_RETH)
			);
			await invalidate(['branches']);

			expect(safetyMode.getBranchStatus(0)?.isBelowCcr).toBe(true);
		});

		it('reads nothing before the first read', async () => {
			await import('#lib/stores/protocol/safetyMode.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');

			await invalidate(['branches']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});
});
