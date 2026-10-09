import { describe, it, expect, vi } from 'vitest';

// The utils module imports wagmi/web3 for fetchRedeemableTroves (tested in
// the integration suite); stub them so the pure math imports cleanly
vi.mock('@wagmi/core', () => ({ readContract: vi.fn() }));
vi.mock('#lib/web3/index.js', () => ({ wagmiConfig: {}, getProtocolContract: vi.fn() }));

import {
	URGENT_REDEMPTION_BONUS_MULTIPLIER,
	URGENT_REDEMPTION_DEFAULT_SLIPPAGE,
	calculateICR,
	addICRToTroves,
	effectiveRedeemable,
	sortByRedeemableValue,
	selectOptimalTroves,
	calculateRedemptionOutput,
	calculateMinCollateral,
	shortenTroveId,
	type TroveWithICR
} from '#lib/transactions/urgentRedemption.js';

const ONE = 10n ** 18n;
const PRICE = 2000n * ONE; // $2000

function trove(troveId: bigint, debt: bigint, coll: bigint, price: bigint = PRICE): TroveWithICR {
	return {
		troveId,
		debt,
		coll,
		interestRate: 5n * 10n ** 16n,
		icr: calculateICR(coll, debt, price)
	};
}

describe('urgent redemption math', () => {
	describe('effectiveRedeemable', () => {
		it('returns the debt when the trove is debt-limited', () => {
			// coll worth (1 * 2000)/1.02 ≈ 1960 BOLD > 1000 debt
			expect(effectiveRedeemable({ debt: 1000n * ONE, coll: ONE }, PRICE)).toBe(1000n * ONE);
		});

		it('returns coll*price/1.02 (truncating) when collateral-limited', () => {
			const expected = (ONE * PRICE) / URGENT_REDEMPTION_BONUS_MULTIPLIER;
			expect(effectiveRedeemable({ debt: 3000n * ONE, coll: ONE }, PRICE)).toBe(expected);
			expect(expected).toBe(1960784313725490196078n);
		});
	});

	describe('sortByRedeemableValue', () => {
		it('orders descending by effective redeemable value without mutating', () => {
			const small = trove(1n, 100n * ONE, ONE);
			const large = trove(2n, 1500n * ONE, ONE);
			const mid = trove(3n, 500n * ONE, ONE);
			const input = [small, large, mid];

			const sorted = sortByRedeemableValue(input, PRICE);

			expect(sorted.map((t) => t.troveId)).toEqual([2n, 3n, 1n]);
			expect(input.map((t) => t.troveId)).toEqual([1n, 2n, 3n]);
		});
	});

	describe('selectOptimalTroves', () => {
		it('filters zero-debt troves', () => {
			const zombie = trove(1n, 0n, ONE);
			const live = trove(2n, 1000n * ONE, ONE);

			const result = selectOptimalTroves([zombie, live], 500n * ONE, PRICE);

			expect(result.selectedTroves.map((t) => t.troveId)).toEqual([2n]);
			expect(result.isAmountCapped).toBe(false);
			expect(result.actualBoldToRedeem).toBe(500n * ONE);
		});

		it('stops accumulating once the request is covered', () => {
			const troves = [
				trove(1n, 1000n * ONE, ONE),
				trove(2n, 800n * ONE, ONE),
				trove(3n, 600n * ONE, ONE)
			];

			// 1000 covers it after the first trove; second never selected
			const result = selectOptimalTroves(troves, 900n * ONE, PRICE);

			expect(result.selectedTroves.map((t) => t.troveId)).toEqual([1n]);
			expect(result.totalDebt).toBe(1000n * ONE);
			expect(result.totalColl).toBe(ONE);
			expect(result.actualBoldToRedeem).toBe(900n * ONE);
			expect(result.isAmountCapped).toBe(false);
		});

		it('caps the amount when the whole set covers less than requested', () => {
			const troves = [trove(1n, 300n * ONE, ONE), trove(2n, 200n * ONE, ONE)];

			const result = selectOptimalTroves(troves, 1000n * ONE, PRICE);

			expect(result.selectedTroves).toHaveLength(2);
			expect(result.isAmountCapped).toBe(true);
			// Both troves are debt-limited, so total redeemable = total debt
			expect(result.actualBoldToRedeem).toBe(500n * ONE);
		});

		it('returns an empty capped selection for no troves', () => {
			const result = selectOptimalTroves([], 1000n * ONE, PRICE);

			expect(result.selectedTroves).toEqual([]);
			expect(result.actualBoldToRedeem).toBe(0n);
			expect(result.isAmountCapped).toBe(true);
		});
	});

	describe('calculateRedemptionOutput', () => {
		it('prices a partial redemption of a debt-covered trove at bold*1.02/price', () => {
			const selected = [trove(1n, 2000n * ONE, 10n * ONE)];

			const output = calculateRedemptionOutput(selected, 1000n * ONE, PRICE);

			// 1000 BOLD at $2000 = 0.5 coll without bonus; 0.51 with the 2% bonus
			expect(output.collateralWithoutBonus).toBe(ONE / 2n);
			expect(output.collateral).toBe((51n * ONE) / 100n);
			expect(output.bonus).toBe(ONE / 100n); // exactly 2% of 0.5
		});

		it('takes all collateral of a collateral-limited trove', () => {
			// Trove owes 5000 but only has 1 coll ($2000): absorbs ~1960 BOLD
			const selected = [trove(1n, 5000n * ONE, ONE)];

			const output = calculateRedemptionOutput(selected, 4000n * ONE, PRICE);

			expect(output.collateral).toBe(ONE);
			expect(output.collateralWithoutBonus).toBe(980392156862745098n);
			expect(output.bonus).toBe(ONE - 980392156862745098n);
		});

		it('bonus equals collateral minus collateralWithoutBonus', () => {
			const selected = [trove(1n, 1500n * ONE, ONE), trove(2n, 700n * ONE, ONE)];

			const output = calculateRedemptionOutput(selected, 2000n * ONE, PRICE);

			expect(output.bonus).toBe(output.collateral - output.collateralWithoutBonus);
			expect(output.bonus > 0n).toBe(true);
		});

		it('returns zeros for an empty selection or zero price', () => {
			const zeroOutput = { collateral: 0n, collateralWithoutBonus: 0n, bonus: 0n };
			expect(calculateRedemptionOutput([], 1000n * ONE, PRICE)).toEqual(zeroOutput);
			expect(calculateRedemptionOutput([trove(1n, 1000n * ONE, ONE)], 1000n * ONE, 0n)).toEqual(
				zeroOutput
			);
		});
	});

	describe('calculateMinCollateral', () => {
		it('applies the default 1% slippage', () => {
			expect(calculateMinCollateral(ONE, URGENT_REDEMPTION_DEFAULT_SLIPPAGE)).toBe(
				(99n * ONE) / 100n
			);
		});

		it('applies a custom slippage', () => {
			expect(calculateMinCollateral(2n * ONE, 5n * 10n ** 16n)).toBe((190n * ONE) / 100n);
		});

		it('returns the expected collateral at zero slippage', () => {
			expect(calculateMinCollateral(ONE, 0n)).toBe(ONE);
		});
	});

	describe('calculateICR / addICRToTroves', () => {
		it('computes coll*price/debt at 18 decimals', () => {
			expect(calculateICR(2n * ONE, 1000n * ONE, 1000n * ONE)).toBe(2n * ONE);
		});

		it('returns 0 for zero debt instead of dividing by zero', () => {
			expect(calculateICR(ONE, 0n, PRICE)).toBe(0n);
		});

		it('annotates troves with their ICR', () => {
			const [withIcr] = addICRToTroves(
				[{ troveId: 1n, debt: 1000n * ONE, coll: ONE, interestRate: 0n }],
				1000n * ONE
			);
			expect(withIcr!.icr).toBe(ONE);
		});
	});

	describe('shortenTroveId', () => {
		it('shortens a 256-bit id to 0xhead…tail', () => {
			const id = BigInt('0x' + 'abcd' + '0'.repeat(56) + '1234');
			expect(shortenTroveId(id)).toBe('0xabcd…1234');
		});

		it('pads short ids to the full 64 hex chars', () => {
			expect(shortenTroveId(5n)).toBe('0x0000…0005');
		});
	});
});
