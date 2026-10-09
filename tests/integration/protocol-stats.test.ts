import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { protocolStats } from '#lib/stores/stats.svelte.js';
import { graphQuery } from '#lib/graphql/index.js';
import type {
	InterestRateBracketsResponse,
	CollateralsResponse
} from '#lib/graphql/queries/stats.js';

// Mock the graphql client
vi.mock('#lib/graphql/index.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/graphql/index.js')>();
	return {
		...original,
		graphQuery: vi.fn()
	};
});

// Trove counts now come from TroveManager.getTroveIdsCount() on-chain rather
// than from counting subgraph rows, so they are a multicall, not a query.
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

/** Shape a getTroveIdsCount() multicall result for the three branches. */
function troveCountResults(eth: bigint, wsteth: bigint, reth: bigint) {
	return [{ result: eth }, { result: wsteth }, { result: reth }];
}

// Mock responses
const mockBracketsResponse: InterestRateBracketsResponse = {
	interestRateBrackets: [
		{
			id: '0:50000000000000000',
			collateral: { collIndex: 0 },
			rate: '50000000000000000', // 5%
			totalDebt: '10000000000000000000000000' // 10M BOLD
		},
		{
			id: '0:60000000000000000',
			collateral: { collIndex: 0 },
			rate: '60000000000000000', // 6%
			totalDebt: '5000000000000000000000000' // 5M BOLD
		},
		{
			id: '1:45000000000000000',
			collateral: { collIndex: 1 },
			rate: '45000000000000000', // 4.5%
			totalDebt: '8000000000000000000000000' // 8M BOLD
		},
		{
			id: '2:55000000000000000',
			collateral: { collIndex: 2 },
			rate: '55000000000000000', // 5.5%
			totalDebt: '3000000000000000000000000' // 3M BOLD
		}
	]
};

// 3 ETH, 2 WSTETH, 1 RETH open troves
const DEFAULT_TROVE_COUNTS = [3n, 2n, 1n] as const;

const mockCollateralsResponse: CollateralsResponse = {
	collaterals: [
		{ id: '0', collIndex: 0, minCollRatio: '1100000000000000000' }, // 110%
		{ id: '1', collIndex: 1, minCollRatio: '1200000000000000000' }, // 120%
		{ id: '2', collIndex: 2, minCollRatio: '1200000000000000000' } // 120%
	]
};

describe('ProtocolStatsStore', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		protocolStats.clear();
		mockReadContracts.mockResolvedValue(troveCountResults(...DEFAULT_TROVE_COUNTS));
	});

	afterEach(() => {
		protocolStats.clear();
	});

	describe('initialization', () => {
		it('starts with empty state', () => {
			expect(protocolStats.stats).toBe(null);
			expect(protocolStats.loading).toBe(false);
			expect(protocolStats.error).toBe(null);
			expect(protocolStats.lastUpdated).toBe(null);
		});

		it('formattedTotalDebt is null initially', () => {
			expect(protocolStats.formattedTotalDebt).toBe(null);
		});
	});

	describe('fetchStats', () => {
		it('fetches all stats data in parallel', async () => {
			vi.mocked(graphQuery)
				.mockResolvedValueOnce(mockBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			// One brackets page (short, so no second page) + collaterals
			expect(graphQuery).toHaveBeenCalledTimes(2);
			expect(protocolStats.loading).toBe(false);
			expect(protocolStats.lastUpdated).toBeInstanceOf(Date);
			expect(protocolStats.stats).not.toBe(null);
		});

		it('sets loading state during fetch', async () => {
			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			vi.mocked(graphQuery).mockReturnValue(promise as Promise<unknown>);

			const fetchPromise = protocolStats.fetchStats();
			expect(protocolStats.loading).toBe(true);

			resolveRequest!(mockBracketsResponse);
			await fetchPromise.catch(() => {}); // Ignore error from incomplete mocks
		});

		it('handles fetch errors gracefully', async () => {
			const error = new Error('Network error');
			vi.mocked(graphQuery).mockRejectedValueOnce(error);

			await protocolStats.fetchStats();

			expect(protocolStats.error).toEqual(error);
			expect(protocolStats.loading).toBe(false);
			expect(protocolStats.stats).toBe(null);
		});
	});

	describe('computed stats', () => {
		beforeEach(async () => {
			vi.mocked(graphQuery)
				.mockResolvedValueOnce(mockBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();
		});

		it('calculates total debt across all branches', () => {
			// ETH: 10M + 5M = 15M, WSTETH: 8M, RETH: 3M = 26M total
			const totalDebt = protocolStats.stats?.totalDebt;
			expect(totalDebt).toBe(BigInt('26000000000000000000000000'));
		});

		it('calculates total active troves', () => {
			expect(protocolStats.stats?.totalActiveTroves).toBe(6);
		});

		it('provides branch-level stats', () => {
			const branches = protocolStats.stats?.branches;
			expect(branches).toHaveLength(3);

			// ETH branch
			expect(branches?.[0].collateralSymbol).toBe('ETH');
			expect(branches?.[0].totalDebt).toBe(BigInt('15000000000000000000000000'));
			expect(branches?.[0].activeTroves).toBe(3);
			expect(branches?.[0].minCollRatio).toBe(110);

			// WSTETH branch
			expect(branches?.[1].collateralSymbol).toBe('WSTETH');
			expect(branches?.[1].totalDebt).toBe(BigInt('8000000000000000000000000'));
			expect(branches?.[1].activeTroves).toBe(2);
			expect(branches?.[1].minCollRatio).toBe(120);

			// RETH branch
			expect(branches?.[2].collateralSymbol).toBe('RETH');
			expect(branches?.[2].totalDebt).toBe(BigInt('3000000000000000000000000'));
			expect(branches?.[2].activeTroves).toBe(1);
		});
	});

	describe('formattedTotalDebt', () => {
		it('formats millions correctly', async () => {
			vi.mocked(graphQuery)
				.mockResolvedValueOnce(mockBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.formattedTotalDebt).toBe('26.00M');
		});

		it('formats thousands correctly', async () => {
			const smallBracketsResponse: InterestRateBracketsResponse = {
				interestRateBrackets: [
					{
						id: '0:50000000000000000',
						collateral: { collIndex: 0 },
						rate: '50000000000000000',
						totalDebt: '500000000000000000000000' // 500K BOLD
					}
				]
			};

			vi.mocked(graphQuery)
				.mockResolvedValueOnce(smallBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();

			expect(protocolStats.formattedTotalDebt).toBe('500.00K');
		});
	});

	describe('getBranchStats', () => {
		beforeEach(async () => {
			vi.mocked(graphQuery)
				.mockResolvedValueOnce(mockBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();
		});

		it('returns stats for valid collateral symbol', () => {
			const ethStats = protocolStats.getBranchStats('ETH');
			expect(ethStats).toBeDefined();
			expect(ethStats?.collateralSymbol).toBe('ETH');
			expect(ethStats?.activeTroves).toBe(3);
		});

		it('returns undefined for invalid collateral symbol', () => {
			expect(protocolStats.getBranchStats('INVALID')).toBeUndefined();
		});
	});

	describe('getFormattedBranchDebt', () => {
		beforeEach(async () => {
			vi.mocked(graphQuery)
				.mockResolvedValueOnce(mockBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();
		});

		it('formats branch debt in millions', () => {
			expect(protocolStats.getFormattedBranchDebt('ETH')).toBe('15.0M');
			expect(protocolStats.getFormattedBranchDebt('WSTETH')).toBe('8.0M');
			expect(protocolStats.getFormattedBranchDebt('RETH')).toBe('3.0M');
		});

		it('returns dash for invalid collateral', () => {
			expect(protocolStats.getFormattedBranchDebt('INVALID')).toBe('-');
		});
	});

	describe('clear', () => {
		it('resets all state', async () => {
			vi.mocked(graphQuery)
				.mockResolvedValueOnce(mockBracketsResponse)
				.mockResolvedValueOnce(mockCollateralsResponse);

			await protocolStats.fetchStats();
			expect(protocolStats.stats).not.toBe(null);

			protocolStats.clear();

			expect(protocolStats.stats).toBe(null);
			expect(protocolStats.error).toBe(null);
			expect(protocolStats.lastUpdated).toBe(null);
		});
	});
});
