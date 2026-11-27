import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { protocolStats } from '#lib/stores/stats.svelte.js';
import { graphQuery } from '#lib/internals/graphql/index.js';
import type { InterestRateBracketsResponse } from '#lib/internals/graphql/queries/stats.js';
import { branchReads } from '../mocks/branchReads.js';

// Mock the graphql client
vi.mock('#lib/internals/graphql/index.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/internals/graphql/index.js')>();
	return {
		...original,
		graphQuery: vi.fn()
	};
});

// Active-trove counts (SortedTroves) and branch debts (TroveManager) come from
// the chain rather than from counting and summing subgraph rows, so they are a
// multicall, not a query.
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		abi: [],
		address: `0x${branchId}${contractName}` as `0x${string}`
	}))
}));

const E18 = 10n ** 18n;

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
// The chain's entire debt per branch: above what the brackets above sum to
// (15M, 8M and 3M), which leave out the interest accrued since each trove
// last changed
const DEFAULT_BRANCH_DEBTS = [15_300_000n * E18, 8_120_000n * E18, 3_070_000n * E18] as const;

describe('ProtocolStatsStore', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		protocolStats.clear();
		mockReadContracts.mockImplementation(
			branchReads({ counts: DEFAULT_TROVE_COUNTS, debts: DEFAULT_BRANCH_DEBTS })
		);
	});

	afterEach(() => {
		protocolStats.clear();
	});

	describe('initialization', () => {
		it('starts with empty state', () => {
			expect(protocolStats.stats).toBe(null);
			expect(protocolStats.hasBrackets).toBe(false);
			expect(protocolStats.bracketsLoading).toBe(false);
			expect(protocolStats.figuresLoading).toBe(false);
			expect(protocolStats.bracketsError).toBe(null);
			expect(protocolStats.bracketsUpdated).toBe(null);
		});
	});

	describe('fetchStats', () => {
		it('fetches all stats data in parallel', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce(mockBracketsResponse);

			await protocolStats.fetchStats();

			// One brackets page (short, so no second page)
			expect(graphQuery).toHaveBeenCalledTimes(1);
			expect(protocolStats.bracketsLoading).toBe(false);
			expect(protocolStats.figuresLoading).toBe(false);
			expect(protocolStats.bracketsUpdated).toBeInstanceOf(Date);
			expect(protocolStats.hasBrackets).toBe(true);
			expect(protocolStats.stats).not.toBe(null);
		});

		it('sets loading state during fetch', async () => {
			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			vi.mocked(graphQuery).mockReturnValue(promise as Promise<unknown>);

			const fetchPromise = protocolStats.fetchStats();
			expect(protocolStats.bracketsLoading).toBe(true);
			expect(protocolStats.figuresLoading).toBe(true);

			resolveRequest!(mockBracketsResponse);
			await fetchPromise.catch(() => {}); // Ignore error from incomplete mocks
		});

		// Read together, a subgraph that failed (or none configured) left the
		// dashboard's debt and trove counts "—", with the chain answering
		it("keeps the chain's figures when the brackets can't be read", async () => {
			const error = new Error('Network error');
			vi.mocked(graphQuery).mockRejectedValueOnce(error);

			await protocolStats.fetchStats();

			expect(protocolStats.bracketsError).toEqual(error);
			expect(protocolStats.bracketsLoading).toBe(false);
			expect(protocolStats.hasBrackets).toBe(false);
			expect(protocolStats.getDebtInFront(0, 5n * 10n ** 16n)).toBe(null);
			expect(protocolStats.stats?.totalDebt).toBe(26_490_000n * E18);
			expect(protocolStats.stats?.totalActiveTroves).toBe(6);
		});

		it("keeps the brackets when the chain's figures can't be read", async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce(mockBracketsResponse);
			mockReadContracts.mockRejectedValue(new Error('RPC down'));

			await protocolStats.fetchStats();

			expect(protocolStats.stats).toBe(null);
			expect(protocolStats.bracketsError).toBe(null);
			expect(protocolStats.hasBrackets).toBe(true);
			// 6% sits behind ETH's 10M at 5%
			expect(protocolStats.getDebtInFront(0, 6n * 10n ** 16n)?.debtInFront).toBe(10_000_000n * E18);
		});
	});

	describe('computed stats', () => {
		beforeEach(async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce(mockBracketsResponse);

			await protocolStats.fetchStats();
		});

		it("totals the chain's entire debt of the branches, not the brackets' recorded debt", () => {
			// 15.3M + 8.12M + 3.07M; the brackets sum to 26M
			expect(protocolStats.stats?.totalDebt).toBe(26_490_000n * E18);
		});

		it('calculates total active troves', () => {
			expect(protocolStats.stats?.totalActiveTroves).toBe(6);
		});

		it('provides branch-level stats', () => {
			const branches = protocolStats.stats?.branches;
			expect(branches).toHaveLength(3);

			// ETH branch
			expect(branches?.[0]!.collateralSymbol).toBe('ETH');
			expect(branches?.[0]!.totalDebt).toBe(15_300_000n * E18);
			expect(branches?.[0]!.activeTroves).toBe(3);

			// WSTETH branch
			expect(branches?.[1]!.collateralSymbol).toBe('WSTETH');
			expect(branches?.[1]!.totalDebt).toBe(8_120_000n * E18);
			expect(branches?.[1]!.activeTroves).toBe(2);

			// RETH branch
			expect(branches?.[2]!.collateralSymbol).toBe('RETH');
			expect(branches?.[2]!.totalDebt).toBe(3_070_000n * E18);
			expect(branches?.[2]!.activeTroves).toBe(1);
		});
	});

	describe('clear', () => {
		it('resets all state', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce(mockBracketsResponse);

			await protocolStats.fetchStats();
			expect(protocolStats.stats).not.toBe(null);

			protocolStats.clear();

			expect(protocolStats.stats).toBe(null);
			expect(protocolStats.hasBrackets).toBe(false);
			expect(protocolStats.bracketsError).toBe(null);
			expect(protocolStats.bracketsUpdated).toBe(null);
		});
	});
});
