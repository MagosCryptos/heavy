import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock wallet store with controllable address
let mockWalletAddress: `0x${string}` | undefined = undefined;

vi.mock('#lib/stores/wallet.svelte.js', () => ({
	wallet: {
		get address() {
			return mockWalletAddress;
		}
	}
}));

// Mock liquityStats store
let mockLiquityStatsLoaded = false;
const mockGetSpApy = vi.fn();

vi.mock('#lib/stores/liquityStats.svelte.js', () => ({
	liquityStats: {
		get isLoaded() {
			return mockLiquityStatsLoaded;
		},
		getSpApy: (symbol: string) => mockGetSpApy(symbol)
	}
}));

// Mock sbold utilities
let mockSboldEnabled = true;
let mockYboldEnabled = false;
const mockGetSboldPosition = vi.fn();
const mockGetSboldStats = vi.fn();
const mockPreviewSboldDeposit = vi.fn();
const mockPreviewSboldRedeem = vi.fn();

vi.mock('#lib/sbold/index.js', () => ({
	isSboldEnabled: () => mockSboldEnabled,
	isYboldEnabled: () => mockYboldEnabled,
	getSboldPosition: (...args: unknown[]) => mockGetSboldPosition(...args),
	getSboldStats: (...args: unknown[]) => mockGetSboldStats(...args),
	previewSboldDeposit: (...args: unknown[]) => mockPreviewSboldDeposit(...args),
	previewSboldRedeem: (...args: unknown[]) => mockPreviewSboldRedeem(...args),
	calculateSboldApr: (
		poolAprs: (number | null)[],
		weights: { branchId: number; weight: number }[]
	) => {
		let weightedSum = 0;
		let totalWeight = 0;
		for (const { branchId, weight } of weights) {
			const apr = poolAprs[branchId];
			if (apr !== null && weight > 0) {
				weightedSum += apr * weight;
				totalWeight += weight;
			}
		}
		return totalWeight > 0 ? weightedSum / totalWeight : 0;
	},
	YBOLD_URL: 'https://ybold.example.com'
}));

// Test data
const USER_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678' as const;

const mockPosition = {
	owner: USER_ADDRESS,
	sboldBalance: 1000n * 10n ** 18n, // 1000 sBOLD
	boldValue: 1050n * 10n ** 18n // 1050 BOLD (rate ~1.05)
};

const mockStats = {
	totalSupply: 1_000_000n * 10n ** 18n, // 1M sBOLD
	totalBold: 1_050_000n * 10n ** 18n, // 1.05M BOLD
	sboldRate: 1.05,
	weights: [
		{ branchId: 0, weight: 0.4 }, // 40% ETH
		{ branchId: 1, weight: 0.35 }, // 35% WSTETH
		{ branchId: 2, weight: 0.25 } // 25% RETH
	]
};

const mockDepositPreview = {
	boldAmount: 100n * 10n ** 18n,
	sboldAmount: 95n * 10n ** 18n,
	feeAmount: 1n * 10n ** 17n, // 0.1 BOLD fee
	isFeeNegligible: false
};

const mockRedeemPreview = {
	sboldAmount: 100n * 10n ** 18n,
	boldAmount: 105n * 10n ** 18n
};

describe('SboldStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockWalletAddress = undefined;
		mockSboldEnabled = true;
		mockYboldEnabled = false;
		mockLiquityStatsLoaded = false;
		vi.resetModules();
	});

	afterEach(() => {
		mockWalletAddress = undefined;
		mockSboldEnabled = true;
		mockYboldEnabled = false;
		mockLiquityStatsLoaded = false;
	});

	describe('initialization', () => {
		it('starts with null position', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.position).toBe(null);
			expect(sbold.positionLoading).toBe(false);
			expect(sbold.positionError).toBe(null);
		});

		it('starts with null stats', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.stats).toBe(null);
			expect(sbold.statsLoading).toBe(false);
			expect(sbold.statsError).toBe(null);
		});

		it('has correct derived defaults', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.hasPosition).toBe(false);
			expect(sbold.sboldRate).toBe(1);
			expect(sbold.boldValue).toBe(0n);
			expect(sbold.sboldBalance).toBe(0n);
			expect(sbold.totalBold).toBe(0n);
			expect(sbold.totalSupply).toBe(0n);
		});

		it('reflects isEnabled from config', async () => {
			mockSboldEnabled = true;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.isEnabled).toBe(true);
		});

		it('reflects isYboldEnabled from config', async () => {
			mockYboldEnabled = true;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.isYboldEnabled).toBe(true);
		});

		it('has yboldUrl set', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.yboldUrl).toBe('https://ybold.example.com');
		});
	});

	describe('fetchPosition', () => {
		it('clears position when SBOLD is disabled', async () => {
			mockSboldEnabled = false;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.position).toBe(null);
			expect(mockGetSboldPosition).not.toHaveBeenCalled();
		});

		it('clears position when wallet is not connected', async () => {
			mockWalletAddress = undefined;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.position).toBe(null);
			expect(mockGetSboldPosition).not.toHaveBeenCalled();
		});

		// A's position landing after B's showed A's sBOLD for B
		it('ignores an earlier account’s position that lands after the current one’s', async () => {
			const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;
			let releaseA!: (value: typeof mockPosition) => void;
			mockGetSboldPosition
				.mockReturnValueOnce(new Promise((resolve) => (releaseA = resolve)))
				.mockResolvedValueOnce({ ...mockPosition, owner: B, sboldBalance: 2n });
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			mockWalletAddress = USER_ADDRESS;
			const fetchA = sbold.fetchPosition();
			mockWalletAddress = B;
			await sbold.fetchPosition();
			releaseA(mockPosition);
			await fetchA;

			expect(sbold.position?.owner).toBe(B);
		});

		it('fetches position for connected wallet', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce(mockPosition);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(mockGetSboldPosition).toHaveBeenCalledWith(USER_ADDRESS);
			expect(sbold.position).toEqual(mockPosition);
			expect(sbold.positionLoading).toBe(false);
			expect(sbold.positionError).toBe(null);
		});

		it('sets loading state during fetch', async () => {
			mockWalletAddress = USER_ADDRESS;
			let resolvePosition: (value: unknown) => void;
			const positionPromise = new Promise((resolve) => {
				resolvePosition = resolve;
			});
			mockGetSboldPosition.mockReturnValueOnce(positionPromise);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const fetchPromise = sbold.fetchPosition();
			expect(sbold.positionLoading).toBe(true);

			resolvePosition!(mockPosition);
			await fetchPromise;

			expect(sbold.positionLoading).toBe(false);
		});

		it('handles errors gracefully', async () => {
			mockWalletAddress = USER_ADDRESS;
			const error = new Error('RPC error');
			mockGetSboldPosition.mockRejectedValueOnce(error);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.positionError).toEqual(error);
			expect(sbold.positionLoading).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockRejectedValueOnce('string error');
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.positionError).toBeInstanceOf(Error);
			expect(sbold.positionError?.message).toBe('Failed to fetch SBOLD position');
		});

		it('clears previous error on successful fetch', async () => {
			mockWalletAddress = USER_ADDRESS;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			// First fetch fails
			mockGetSboldPosition.mockRejectedValueOnce(new Error('Failed'));
			await sbold.fetchPosition();
			expect(sbold.positionError).not.toBe(null);

			// Second fetch succeeds
			mockGetSboldPosition.mockResolvedValueOnce(mockPosition);
			await sbold.fetchPosition();

			expect(sbold.positionError).toBe(null);
		});
	});

	describe('fetchStats', () => {
		it('clears stats when SBOLD is disabled', async () => {
			mockSboldEnabled = false;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.stats).toBe(null);
			expect(mockGetSboldStats).not.toHaveBeenCalled();
		});

		it('fetches stats successfully', async () => {
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(mockGetSboldStats).toHaveBeenCalled();
			expect(sbold.stats).toEqual(mockStats);
			expect(sbold.statsLoading).toBe(false);
			expect(sbold.statsError).toBe(null);
		});

		it('sets loading state during fetch', async () => {
			let resolveStats: (value: unknown) => void;
			const statsPromise = new Promise((resolve) => {
				resolveStats = resolve;
			});
			mockGetSboldStats.mockReturnValueOnce(statsPromise);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const fetchPromise = sbold.fetchStats();
			expect(sbold.statsLoading).toBe(true);

			resolveStats!(mockStats);
			await fetchPromise;

			expect(sbold.statsLoading).toBe(false);
		});

		it('handles errors gracefully', async () => {
			const error = new Error('Contract error');
			mockGetSboldStats.mockRejectedValueOnce(error);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.statsError).toEqual(error);
			expect(sbold.statsLoading).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			mockGetSboldStats.mockRejectedValueOnce('string error');
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.statsError).toBeInstanceOf(Error);
			expect(sbold.statsError?.message).toBe('Failed to fetch SBOLD stats');
		});

		it('clears previous error on successful fetch', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			// First fetch fails
			mockGetSboldStats.mockRejectedValueOnce(new Error('Failed'));
			await sbold.fetchStats();
			expect(sbold.statsError).not.toBe(null);

			// Second fetch succeeds
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			await sbold.fetchStats();

			expect(sbold.statsError).toBe(null);
		});
	});

	describe('fetchAll', () => {
		it('fetches both position and stats', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce(mockPosition);
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchAll();

			expect(mockGetSboldPosition).toHaveBeenCalled();
			expect(mockGetSboldStats).toHaveBeenCalled();
			expect(sbold.position).toEqual(mockPosition);
			expect(sbold.stats).toEqual(mockStats);
		});

		it('handles partial failures', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockRejectedValueOnce(new Error('Position error'));
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchAll();

			expect(sbold.positionError).not.toBe(null);
			expect(sbold.stats).toEqual(mockStats);
		});
	});

	describe('derived: hasPosition', () => {
		it('returns false when position is null', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.hasPosition).toBe(false);
		});

		it('returns false when sboldBalance is 0', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce({
				...mockPosition,
				sboldBalance: 0n
			});
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.hasPosition).toBe(false);
		});

		it('returns true when sboldBalance is positive', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce(mockPosition);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.hasPosition).toBe(true);
		});
	});

	describe('derived: sboldRate', () => {
		it('returns 1 when stats is null', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.sboldRate).toBe(1);
		});

		it('returns rate from stats', async () => {
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.sboldRate).toBe(1.05);
		});
	});

	describe('derived: boldValue and sboldBalance', () => {
		it('returns 0n when position is null', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.boldValue).toBe(0n);
			expect(sbold.sboldBalance).toBe(0n);
		});

		it('returns values from position', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce(mockPosition);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.boldValue).toBe(1050n * 10n ** 18n);
			expect(sbold.sboldBalance).toBe(1000n * 10n ** 18n);
		});
	});

	describe('derived: totalBold and totalSupply', () => {
		it('returns 0n when stats is null', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.totalBold).toBe(0n);
			expect(sbold.totalSupply).toBe(0n);
		});

		it('returns values from stats', async () => {
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.totalBold).toBe(1_050_000n * 10n ** 18n);
			expect(sbold.totalSupply).toBe(1_000_000n * 10n ** 18n);
		});
	});

	describe('derived: apr', () => {
		it('returns 0 when stats is null', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.apr).toBe(0);
		});

		it('returns 0 when liquityStats is not loaded', async () => {
			mockLiquityStatsLoaded = false;
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.apr).toBe(0);
		});

		it('calculates weighted APR from pool APRs', async () => {
			mockLiquityStatsLoaded = true;
			mockGetSpApy.mockImplementation((symbol: string) => {
				const aprs: Record<string, number> = {
					ETH: 5.0, // 5%
					WSTETH: 6.0, // 6%
					RETH: 4.0 // 4%
				};
				return aprs[symbol] ?? null;
			});
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			// Weighted: 5*0.4 + 6*0.35 + 4*0.25 = 2 + 2.1 + 1 = 5.1
			expect(sbold.apr).toBeCloseTo(5.1, 2);
		});

		it('handles null pool APRs', async () => {
			mockLiquityStatsLoaded = true;
			mockGetSpApy.mockImplementation((symbol: string) => {
				if (symbol === 'ETH') return 5.0;
				return null; // Other pools have no data
			});
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			// Only ETH contributes: 5 * 0.4 / 0.4 = 5
			expect(sbold.apr).toBe(5);
		});
	});

	describe('previewDeposit', () => {
		it('returns null when SBOLD is disabled', async () => {
			mockSboldEnabled = false;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = await sbold.previewDeposit(100n * 10n ** 18n);

			expect(result).toBe(null);
			expect(mockPreviewSboldDeposit).not.toHaveBeenCalled();
		});

		it('returns null for zero amount', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = await sbold.previewDeposit(0n);

			expect(result).toBe(null);
			expect(mockPreviewSboldDeposit).not.toHaveBeenCalled();
		});

		it('returns deposit preview for valid amount', async () => {
			mockPreviewSboldDeposit.mockResolvedValueOnce(mockDepositPreview);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = await sbold.previewDeposit(100n * 10n ** 18n);

			expect(mockPreviewSboldDeposit).toHaveBeenCalledWith(100n * 10n ** 18n);
			expect(result).toEqual(mockDepositPreview);
		});
	});

	describe('previewRedeem', () => {
		it('returns null when SBOLD is disabled', async () => {
			mockSboldEnabled = false;
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = await sbold.previewRedeem(100n * 10n ** 18n);

			expect(result).toBe(null);
			expect(mockPreviewSboldRedeem).not.toHaveBeenCalled();
		});

		it('returns null for zero amount', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = await sbold.previewRedeem(0n);

			expect(result).toBe(null);
			expect(mockPreviewSboldRedeem).not.toHaveBeenCalled();
		});

		it('returns redeem preview for valid amount', async () => {
			mockPreviewSboldRedeem.mockResolvedValueOnce(mockRedeemPreview);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = await sbold.previewRedeem(100n * 10n ** 18n);

			expect(mockPreviewSboldRedeem).toHaveBeenCalledWith(100n * 10n ** 18n);
			expect(result).toEqual(mockRedeemPreview);
		});
	});

	describe('formatSbold', () => {
		it('formats sBOLD amount with default decimals', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = sbold.formatSbold(1234567890123456789012n); // ~1234.57 sBOLD

			expect(result).toMatch(/1[,.]?234/); // Should contain 1234
		});

		it('formats with custom decimals', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = sbold.formatSbold(1000n * 10n ** 18n, 2);

			expect(result).toMatch(/1[,.]?000/);
		});

		it('handles zero', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = sbold.formatSbold(0n);

			expect(result).toMatch(/0/);
		});
	});

	describe('formatBold', () => {
		it('formats BOLD amount with default decimals', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = sbold.formatBold(1234567890000000000000n); // ~1234.57 BOLD

			expect(result).toMatch(/1[,.]?234/);
		});

		it('formats with custom decimals', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const result = sbold.formatBold(1000n * 10n ** 18n, 4);

			expect(result).toMatch(/1[,.]?000/);
		});
	});

	describe('positionSummary', () => {
		it('returns null when no position', async () => {
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			expect(sbold.positionSummary).toBe(null);
		});

		it('returns null when position has zero balance', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce({
				...mockPosition,
				sboldBalance: 0n
			});
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.positionSummary).toBe(null);
		});

		it('returns formatted summary when position exists', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce(mockPosition);
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();
			await sbold.fetchStats();

			const summary = sbold.positionSummary;
			expect(summary).not.toBe(null);
			expect(summary?.sboldBalance).toBeDefined();
			expect(summary?.boldValue).toBeDefined();
			expect(summary?.rate).toBe('1.0500');
		});
	});

	describe('edge cases', () => {
		it('handles very large balances', async () => {
			mockWalletAddress = USER_ADDRESS;
			const largePosition = {
				...mockPosition,
				sboldBalance: BigInt('999999999999999999999999999999'), // ~1e30
				boldValue: BigInt('1049999999999999999999999999999')
			};
			mockGetSboldPosition.mockResolvedValueOnce(largePosition);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			expect(sbold.sboldBalance).toBe(largePosition.sboldBalance);
			expect(sbold.boldValue).toBe(largePosition.boldValue);
			expect(sbold.hasPosition).toBe(true);
		});

		it('handles rapid successive fetches', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValue(mockPosition);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			const promises = [sbold.fetchPosition(), sbold.fetchPosition(), sbold.fetchPosition()];

			await Promise.all(promises);

			expect(sbold.positionLoading).toBe(false);
			expect(sbold.positionError).toBe(null);
		});

		it('handles wallet disconnect during fetch', async () => {
			mockWalletAddress = USER_ADDRESS;
			mockGetSboldPosition.mockImplementationOnce(async () => {
				// Simulate wallet disconnect during fetch
				mockWalletAddress = undefined;
				return mockPosition;
			});
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchPosition();

			// Should still complete the fetch that was started
			expect(sbold.position).toEqual(mockPosition);
		});

		it('handles all weight on single pool', async () => {
			mockLiquityStatsLoaded = true;
			mockGetSpApy.mockReturnValue(10.0);
			const singlePoolStats = {
				...mockStats,
				weights: [
					{ branchId: 0, weight: 1.0 }, // 100% ETH
					{ branchId: 1, weight: 0 },
					{ branchId: 2, weight: 0 }
				]
			};
			mockGetSboldStats.mockResolvedValueOnce(singlePoolStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.apr).toBe(10.0);
		});

		it('handles zero weights', async () => {
			mockLiquityStatsLoaded = true;
			mockGetSpApy.mockReturnValue(10.0);
			const zeroWeightStats = {
				...mockStats,
				weights: [
					{ branchId: 0, weight: 0 },
					{ branchId: 1, weight: 0 },
					{ branchId: 2, weight: 0 }
				]
			};
			mockGetSboldStats.mockResolvedValueOnce(zeroWeightStats);
			const { sbold } = await import('#lib/stores/sbold.svelte.js');

			await sbold.fetchStats();

			expect(sbold.apr).toBe(0);
		});
	});
});
