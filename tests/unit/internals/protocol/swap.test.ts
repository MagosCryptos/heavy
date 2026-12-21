import { describe, it, expect } from 'vitest';
import {
	SWAP_LOSS_NOTABLE,
	SWAP_LOSS_SEVERE,
	judgeSwap,
	saleLowersLtv
} from '#lib/internals/protocol/rules.js';

const E18 = 10n ** 18n;
const PRICE = 2000n * E18;

describe('judgeSwap', () => {
	it('counts a sale by how far its BOLD falls short of the collateral’s oracle value', () => {
		// 2.5 ETH is worth 5,000 at $2,000; sold for 4,900 BOLD it gives up 2%
		const judged = judgeSwap({
			sells: true,
			collateral: (5n * E18) / 2n,
			bold: 4900n * E18,
			price: PRICE
		});

		expect(judged).toEqual({ oracleValue: 5000n * E18, loss: (2n * E18) / 100n, level: 'notable' });
	});

	it('counts a purchase by how far its BOLD goes over that value', () => {
		const judged = judgeSwap({
			sells: false,
			collateral: (5n * E18) / 2n,
			bold: 5100n * E18,
			price: PRICE
		});

		expect(judged?.loss).toBe((2n * E18) / 100n);
	});

	it('is negative for a swap that does better than the oracle, and fair', () => {
		const sale = judgeSwap({ sells: true, collateral: E18, bold: 2020n * E18, price: PRICE });
		const purchase = judgeSwap({ sells: false, collateral: E18, bold: 1980n * E18, price: PRICE });

		expect(sale).toMatchObject({ loss: -E18 / 100n, level: 'fair' });
		expect(purchase).toMatchObject({ loss: -E18 / 100n, level: 'fair' });
	});

	it('calls a swap out from 1% and asks for it to be accepted from 5%, each bound included', () => {
		const sold = (bold: bigint) =>
			judgeSwap({ sells: true, collateral: E18, bold, price: PRICE })?.level;

		expect(SWAP_LOSS_NOTABLE).toBe(E18 / 100n);
		expect(SWAP_LOSS_SEVERE).toBe((5n * E18) / 100n);
		// 1% of 2,000 is 20, and 5% is 100
		expect(sold(1980n * E18 + 1n)).toBe('fair');
		expect(sold(1980n * E18)).toBe('notable');
		expect(sold(1900n * E18 + 1n)).toBe('notable');
		expect(sold(1900n * E18)).toBe('severe');
		expect(sold(0n)).toBe('severe');
	});

	// The price is then the last one the protocol recorded: 3,000 with ETH at
	// 1,555 calls a sale at the market 48% worse, and 1,000 calls any sale fair
	it('says nothing of how fair a swap is once the oracle has failed', () => {
		const at = (price: bigint) =>
			judgeSwap({
				sells: true,
				collateral: E18,
				bold: 1555n * E18,
				price,
				oracleFailed: true
			})?.level;

		expect(at(3000n * E18)).toBe('unknown');
		expect(at(1000n * E18)).toBe('unknown');
	});

	it('judges nothing without a price or an amount', () => {
		expect(judgeSwap({ sells: true, collateral: E18, bold: E18, price: 0n })).toBeNull();
		expect(judgeSwap({ sells: true, collateral: 0n, bold: E18, price: PRICE })).toBeNull();
	});
});

describe('saleLowersLtv', () => {
	// 10 ETH against 10,000 BOLD: the loan owes 1,000 BOLD per ETH
	const loan = { deposit: 10n * E18, debt: 10_000n * E18 };

	it('holds only while the sale returns more per unit than the loan owes per unit', () => {
		expect(saleLowersLtv(loan, E18, 1000n * E18 + 1n)).toBe(true);
		// At exactly what the loan owes per unit the LTV stays where it is
		expect(saleLowersLtv(loan, E18, 1000n * E18)).toBe(false);
		expect(saleLowersLtv(loan, E18, 999n * E18)).toBe(false);
	});

	it('agrees with the LTV worked out from the position, whatever the price', () => {
		// Sell 2 ETH for 2,100 BOLD: 7,900 against 8 ETH is 987.5 per ETH, down from 1,000
		expect(saleLowersLtv(loan, 2n * E18, 2100n * E18)).toBe(true);
		expect((10_000n - 2100n) * 10n < 10_000n * 8n).toBe(true);
		// Sell 2 ETH for 1,900 BOLD: 8,100 against 8 ETH is 1,012.5 per ETH, up
		expect(saleLowersLtv(loan, 2n * E18, 1900n * E18)).toBe(false);
		expect((10_000n - 1900n) * 10n < 10_000n * 8n).toBe(false);
	});
});
