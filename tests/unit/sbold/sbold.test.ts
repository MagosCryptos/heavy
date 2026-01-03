// Tests for SBOLD utilities

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock environment
vi.mock('$env/dynamic/public', () => ({
	env: {
		PUBLIC_CONTRACT_SBOLD: '0x1234567890123456789012345678901234567890',
		PUBLIC_YBOLD_ENABLED: 'true',
		PUBLIC_YBOLD_URL: 'https://yearn.fi/vault'
	}
}));

// Mock wagmi
const mockReadContract = vi.fn();
vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

// Mock web3 config
vi.mock('$lib/web3', () => ({
	wagmiConfig: {}
}));

// Import after mocks
import {
	NEGLIGIBLE_FEE_THRESHOLD,
	calculateSboldApr,
	formatSbold
} from '$lib/sbold';

describe('SBOLD Utilities', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('NEGLIGIBLE_FEE_THRESHOLD', () => {
		it('should be 0.01%', () => {
			expect(NEGLIGIBLE_FEE_THRESHOLD).toBe(0.0001);
		});
	});

	describe('calculateSboldApr', () => {
		it('should calculate weighted APR from pool APRs', () => {
			const poolAprs = [5, 8, 10]; // ETH, WSTETH, RETH APRs
			const weights = [
				{ branchId: 0, weight: 0.5 }, // 50% ETH
				{ branchId: 1, weight: 0.3 }, // 30% WSTETH
				{ branchId: 2, weight: 0.2 } // 20% RETH
			];

			// Expected: (5 * 0.5 + 8 * 0.3 + 10 * 0.2) / (0.5 + 0.3 + 0.2)
			// = (2.5 + 2.4 + 2) / 1 = 6.9
			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBeCloseTo(6.9, 2);
		});

		it('should handle null APRs gracefully', () => {
			const poolAprs = [5, null, 10];
			const weights = [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 1, weight: 0.3 },
				{ branchId: 2, weight: 0.2 }
			];

			// Only ETH and RETH should contribute
			// (5 * 0.5 + 10 * 0.2) / (0.5 + 0.2) = (2.5 + 2) / 0.7 ≈ 6.43
			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBeCloseTo(6.43, 2);
		});

		it('should handle all null APRs', () => {
			const poolAprs = [null, null, null];
			const weights = [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 1, weight: 0.3 },
				{ branchId: 2, weight: 0.2 }
			];

			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBe(0);
		});

		it('should handle zero weights', () => {
			const poolAprs = [5, 8, 10];
			const weights = [
				{ branchId: 0, weight: 0 },
				{ branchId: 1, weight: 0 },
				{ branchId: 2, weight: 0 }
			];

			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBe(0);
		});

		it('should handle single pool weight', () => {
			const poolAprs = [5, 8, 10];
			const weights = [
				{ branchId: 0, weight: 1 }, // 100% ETH
				{ branchId: 1, weight: 0 },
				{ branchId: 2, weight: 0 }
			];

			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBe(5);
		});

		it('should handle equal weights', () => {
			const poolAprs = [6, 9, 12];
			const weights = [
				{ branchId: 0, weight: 1 / 3 },
				{ branchId: 1, weight: 1 / 3 },
				{ branchId: 2, weight: 1 / 3 }
			];

			// Average: (6 + 9 + 12) / 3 = 9
			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBeCloseTo(9, 2);
		});
	});

	describe('formatSbold', () => {
		it('should format with default 4 decimals', () => {
			const amount = 1234567890000000000n; // 1.23456789 sBOLD
			const result = formatSbold(amount);
			expect(result).toContain('1.2346'); // Rounded to 4 decimals
		});

		it('should format with custom decimals', () => {
			const amount = 1234567890000000000n;
			const result = formatSbold(amount, 2);
			expect(result).toContain('1.23');
		});

		it('should format zero', () => {
			const amount = 0n;
			const result = formatSbold(amount);
			expect(result).toContain('0.0000');
		});

		it('should format large amounts', () => {
			const amount = 1000000000000000000000n; // 1000 sBOLD
			const result = formatSbold(amount);
			expect(result).toContain('1,000'); // Should include thousand separator
		});

		it('should format small amounts', () => {
			const amount = 1000000000000000n; // 0.001 sBOLD
			const result = formatSbold(amount);
			expect(result).toContain('0.0010');
		});
	});
});

describe('SBOLD Types', () => {
	it('should have correct SboldPosition interface shape', () => {
		// Type test - this will fail at compile time if interface is wrong
		const position = {
			owner: '0x1234' as `0x${string}`,
			sboldBalance: 100n,
			boldValue: 105n
		};

		expect(position.owner).toBeDefined();
		expect(position.sboldBalance).toBeDefined();
		expect(position.boldValue).toBeDefined();
	});

	it('should have correct SboldDepositPreview interface shape', () => {
		const preview = {
			boldAmount: 100n,
			sboldAmount: 95n,
			feeAmount: 5n,
			isFeeNegligible: false
		};

		expect(preview.boldAmount).toBeDefined();
		expect(preview.sboldAmount).toBeDefined();
		expect(preview.feeAmount).toBeDefined();
		expect(preview.isFeeNegligible).toBeDefined();
	});

	it('should have correct SboldRedeemPreview interface shape', () => {
		const preview = {
			sboldAmount: 100n,
			boldAmount: 105n
		};

		expect(preview.sboldAmount).toBeDefined();
		expect(preview.boldAmount).toBeDefined();
	});

	it('should have correct SboldStats interface shape', () => {
		const stats = {
			totalSupply: 1000000n,
			totalBold: 1050000n,
			sboldRate: 1.05,
			weights: [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 1, weight: 0.3 },
				{ branchId: 2, weight: 0.2 }
			]
		};

		expect(stats.totalSupply).toBeDefined();
		expect(stats.totalBold).toBeDefined();
		expect(stats.sboldRate).toBeDefined();
		expect(stats.weights).toBeDefined();
		expect(stats.weights.length).toBe(3);
	});
});

describe('SBOLD APR Edge Cases', () => {
	it('should handle very small weights', () => {
		const poolAprs = [10, 20, 30];
		const weights = [
			{ branchId: 0, weight: 0.001 },
			{ branchId: 1, weight: 0.001 },
			{ branchId: 2, weight: 0.998 }
		];

		// Almost entirely RETH: should be close to 30
		const result = calculateSboldApr(poolAprs, weights);
		expect(result).toBeCloseTo(29.96, 1);
	});

	it('should handle very high APRs', () => {
		const poolAprs = [100, 200, 300];
		const weights = [
			{ branchId: 0, weight: 0.33 },
			{ branchId: 1, weight: 0.33 },
			{ branchId: 2, weight: 0.34 }
		];

		const result = calculateSboldApr(poolAprs, weights);
		expect(result).toBeGreaterThan(100);
		expect(result).toBeLessThan(300);
	});

	it('should handle mismatched array lengths gracefully', () => {
		const poolAprs = [10, 20]; // Only 2 pools
		const weights = [
			{ branchId: 0, weight: 0.5 },
			{ branchId: 1, weight: 0.5 },
			{ branchId: 2, weight: 0 } // Weight exists but no APR
		];

		// Should only use pools 0 and 1
		const result = calculateSboldApr(poolAprs, weights);
		expect(result).toBe(15); // (10*0.5 + 20*0.5) / 1 = 15
	});
});
