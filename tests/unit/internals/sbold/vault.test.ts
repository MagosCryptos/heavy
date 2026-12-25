// Tests for SBOLD utilities

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { decodeFunctionResult, maxUint256 } from 'viem';

// Mock environment. Mainnet pins K3 Capital's vault (config/sbold.ts), so
// sBOLD is on only for that address
vi.mock('$app/env/public', async (importOriginal) => ({
	...(await importOriginal<Record<string, string>>()),
	PUBLIC_CONTRACT_SBOLD: '0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11',
	PUBLIC_YBOLD_ENABLED: 'true',
	PUBLIC_YBOLD_URL: 'https://yearn.fi/vault'
}));

// Mock wagmi
const mockReadContract = vi.fn();
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	readContract: (...args: unknown[]) => mockReadContract(...args)
}));

// Mock web3 config
vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {}
}));

// Import after mocks
import { SBoldAbi } from '#lib/internals/abi/SBold.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import {
	calculateSboldApr,
	formatSbold,
	getSboldPosition,
	getSboldStats,
	previewSboldDeposit,
	previewSboldRedeem
} from '#lib/internals/sbold/vault.js';

describe('SBOLD Utilities', () => {
	beforeEach(() => {
		vi.clearAllMocks();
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

		it('leaves out a pool the APRs have no entry for, not counting it as NaN', () => {
			const weights = [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 3, weight: 0.5 }
			];

			expect(calculateSboldApr([5], weights)).toBe(5);
		});

		it('should handle all null APRs', () => {
			const poolAprs = [null, null, null];
			const weights = [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 1, weight: 0.3 },
				{ branchId: 2, weight: 0.2 }
			];

			// No pool has a figure: unknown, which is not an APR of 0
			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBeNull();
		});

		it('should handle zero weights', () => {
			const poolAprs = [5, 8, 10];
			const weights = [
				{ branchId: 0, weight: 0 },
				{ branchId: 1, weight: 0 },
				{ branchId: 2, weight: 0 }
			];

			const result = calculateSboldApr(poolAprs, weights);
			expect(result).toBeNull();
		});

		it('is 0 when the pools really pay 0', () => {
			const weights = [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 1, weight: 0.5 }
			];

			expect(calculateSboldApr([0, 0], weights)).toBe(0);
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

		// (100 * 0.33 + 200 * 0.33 + 300 * 0.34) / 1 = 33 + 66 + 102
		expect(calculateSboldApr(poolAprs, weights)).toBeCloseTo(201, 6);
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

// The reads returned null on a failed read too, which callers took for
// sBOLD being off
describe('SBOLD vault reads', () => {
	const ACCOUNT = '0x00000000000000000000000000000000000000aa' as const;
	const E18 = 10n ** 18n;
	/** The stability pool of each branch, by branch id */
	const POOLS = BRANCHES.map((branch) => branch.contracts.STABILITY_POOL);

	/** Answer each contract function from `answers` */
	function answer(answers: Record<string, unknown>) {
		mockReadContract.mockImplementation(
			async (
				_config: unknown,
				{ functionName, args }: { functionName: string; args?: unknown[] }
			) => {
				const value = answers[functionName];
				return typeof value === 'function' ? value(args) : value;
			}
		);
	}

	beforeEach(() => {
		mockReadContract.mockReset();
	});

	/** What `sps` answers for a slot of the vault's own list: a pool, its weight and its collateral */
	const slotOf = (pool: string | undefined, weight: bigint | undefined) => [
		pool,
		weight,
		'0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
	];

	/** Which functions the vault was asked, and with what */
	const asked = () =>
		mockReadContract.mock.calls.map(([, call]) => [call.functionName, call.args] as const);

	it("reads the account's shares, what the vault values them at and how many it would redeem", async () => {
		answer({
			balanceOf: 10n * E18,
			maxRedeem: 10n * E18,
			convertToAssets: ([shares]: [bigint]) => (shares * 11n) / 10n
		});
		expect(await getSboldPosition(ACCOUNT)).toEqual({
			owner: ACCOUNT,
			sboldBalance: 10n * E18,
			boldValue: 11n * E18,
			redeemable: 10n * E18
		});
		expect(asked()).toContainEqual(['convertToAssets', [10n * E18]]);
	});

	// The value was `maxWithdraw`, which a vault that pays nothing out answers
	// with 0: a holder of sBOLD worth 2.2 BOLD read 0.00 BOLD
	it('values the shares of a vault that pays nothing out, and says it redeems none', async () => {
		answer({
			balanceOf: 2n * E18,
			maxRedeem: 0n,
			maxWithdraw: 0n,
			convertToAssets: ([shares]: [bigint]) => (shares * 11n) / 10n
		});
		expect(await getSboldPosition(ACCOUNT)).toEqual({
			owner: ACCOUNT,
			sboldBalance: 2n * E18,
			boldValue: (22n * E18) / 10n,
			redeemable: 0n
		});
		expect(asked().map(([name]) => name)).not.toContain('maxWithdraw');
	});

	it('asks for no valuation of no shares', async () => {
		answer({ balanceOf: 0n, maxRedeem: 0n, convertToAssets: 5n });
		expect(await getSboldPosition(ACCOUNT)).toMatchObject({ boldValue: 0n, redeemable: 0n });
		expect(asked().map(([name]) => name)).not.toContain('convertToAssets');
	});

	// What the deployed vault answered sps(0) with, asked 2026-12-21. An ABI
	// that declares fewer outputs than come decodes the first ones, silently
	it('declares each output the deployed vault answers a slot with', () => {
		const answered = `0x${[
			'0000000000000000000000005721cbbd64fc7ae3ef44a0a3f9a790a9264cf9bf',
			'0000000000000000000000000000000000000000000000000000000000000bb8',
			'000000000000000000000000c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
		].join('')}` as const;

		expect(
			decodeFunctionResult({ abi: SBoldAbi, functionName: 'sps', args: [0n], data: answered })
		).toEqual(slotOf('0x5721cbbd64fc7Ae3Ef44A0A3F9a790A9264Cf9BF', 3000n));
	});

	it("reads the vault's supply, BOLD, rate and pool weights", async () => {
		answer({
			totalSupply: 2n * E18,
			calcFragments: [3n * E18, 1n, 1n, 1n],
			maxDeposit: maxUint256,
			sps: ([slot]: [bigint]) => slotOf(POOLS[Number(slot)], [5000n, 3000n, 2000n][Number(slot)])
		});
		expect(await getSboldStats()).toEqual({
			totalSupply: 2n * E18,
			totalBold: 3n * E18,
			sboldRate: 1.5,
			weights: [
				{ branchId: 0, weight: 0.5 },
				{ branchId: 1, weight: 0.3 },
				{ branchId: 2, weight: 0.2 }
			],
			closed: false
		});
	});

	// Paused, over its collateral limit or unable to price the collateral, the
	// vault answers 0 to what it would take, and refuses redemptions as well
	it('says the vault is closed when it would take no deposit', async () => {
		answer({
			totalSupply: E18,
			calcFragments: [E18, 1n, 1n, 1n],
			maxDeposit: 0n,
			sps: ([slot]: [bigint]) => slotOf(POOLS[Number(slot)], 1000n)
		});

		expect(await getSboldStats()).toMatchObject({ closed: true, totalSupply: E18 });
	});

	// The APR weights each branch's pool APR by this. The vault lists its pools
	// by its own slot, so a pool in another slot used to be weighted as the
	// branch at that slot
	it('gives each weight to the branch whose pool it is, whatever the slot', async () => {
		const slots = [POOLS[2], POOLS[0], POOLS[1]];
		answer({
			totalSupply: E18,
			calcFragments: [E18, 1n, 1n, 1n],
			sps: ([slot]: [bigint]) => slotOf(slots[Number(slot)], [1000n, 3000n, 6000n][Number(slot)])
		});

		expect((await getSboldStats())?.weights).toEqual([
			{ branchId: 2, weight: 0.1 },
			{ branchId: 0, weight: 0.3 },
			{ branchId: 1, weight: 0.6 }
		]);
	});

	// .env.example writes addresses in lower case and a contract read returns
	// them checksummed. The pools in the test config have no letters in them, so
	// the first two are given some for this test, one in each case, and the
	// vault answers each in the other
	it('matches a pool by address, in whatever case the vault and the config write it', async () => {
		const [first, second] = [BRANCHES[0]!.contracts, BRANCHES[1]!.contracts];
		const configured = [first.STABILITY_POOL, second.STABILITY_POOL];
		first.STABILITY_POOL = '0x00000000000000000000000000000000000000AB';
		second.STABILITY_POOL = '0x00000000000000000000000000000000000000cd';
		try {
			const answers = [
				'0x00000000000000000000000000000000000000ab',
				'0x00000000000000000000000000000000000000CD',
				POOLS[2]
			];
			answer({
				totalSupply: E18,
				calcFragments: [E18, 1n, 1n, 1n],
				sps: ([slot]: [bigint]) => slotOf(answers[Number(slot)], 1000n)
			});

			expect((await getSboldStats())?.weights.map((entry) => entry.branchId)).toEqual([0, 1, 2]);
		} finally {
			[first.STABILITY_POOL, second.STABILITY_POOL] = configured as [
				typeof first.STABILITY_POOL,
				typeof second.STABILITY_POOL
			];
		}
	});

	it('refuses a vault that allocates to a pool this deployment does not have', async () => {
		const stranger = '0x00000000000000000000000000000000000000cc';
		answer({
			totalSupply: E18,
			calcFragments: [E18, 1n, 1n, 1n],
			sps: ([slot]: [bigint]) => slotOf(slot === 1n ? stranger : POOLS[Number(slot)], 1000n)
		});

		await expect(getSboldStats()).rejects.toThrow(`sBOLD allocates to ${stranger}`);
	});

	it("previews a deposit's shares and entry fee", async () => {
		answer({ previewDeposit: 95n * E18, convertToAssets: 99n * E18 });
		expect(await previewSboldDeposit(100n * E18)).toEqual({
			boldAmount: 100n * E18,
			sboldAmount: 95n * E18,
			feeAmount: 1n * E18,
			isFeeNegligible: false
		});
	});

	// The page shows the entry fee unless it is under 0.01% of the deposit
	it.each([
		['no fee', 0n, true],
		['a fee a little under 0.01%', E18 - 10n ** 15n, true],
		['a fee of exactly 0.01%', E18, false],
		['a fee a little over 0.01%', E18 + 10n ** 15n, false]
	])('previews %s as negligible: %s', async (_name, fee, negligible) => {
		const deposit = 10_000n * E18;
		answer({ previewDeposit: deposit, convertToAssets: deposit - fee });

		expect((await previewSboldDeposit(deposit))?.isFeeNegligible).toBe(negligible);
	});

	it("previews a redemption's BOLD", async () => {
		answer({ previewRedeem: 105n * E18 });
		expect(await previewSboldRedeem(100n * E18)).toEqual({
			sboldAmount: 100n * E18,
			boldAmount: 105n * E18
		});
	});

	it('previews nothing for a zero amount, without reading', async () => {
		expect(await previewSboldDeposit(0n)).toBeNull();
		expect(await previewSboldRedeem(0n)).toBeNull();
		expect(mockReadContract).not.toHaveBeenCalled();
	});

	it.each([
		['getSboldPosition', () => getSboldPosition(ACCOUNT)],
		['getSboldStats', () => getSboldStats()],
		['previewSboldDeposit', () => previewSboldDeposit(10n)],
		['previewSboldRedeem', () => previewSboldRedeem(10n)]
	])('%s throws when the RPC fails', async (_name, read) => {
		mockReadContract.mockRejectedValue(new Error('fetch failed'));
		await expect(read()).rejects.toThrow('fetch failed');
	});

	it('returns null when sBOLD is off, without reading', async () => {
		vi.resetModules();
		vi.doMock('$app/env/public', async (importOriginal) => ({
			...(await importOriginal<Record<string, string>>()),
			PUBLIC_CONTRACT_SBOLD: ''
		}));
		const off = await import('#lib/internals/sbold/vault.js');

		expect(await off.getSboldPosition(ACCOUNT)).toBeNull();
		expect(await off.getSboldStats()).toBeNull();
		expect(await off.previewSboldDeposit(10n)).toBeNull();
		expect(await off.previewSboldRedeem(10n)).toBeNull();
		expect(mockReadContract).not.toHaveBeenCalled();
		vi.doUnmock('$app/env/public');
	});
});
