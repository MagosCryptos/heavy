import { describe, it, expect } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../mocks/show.svelte.js';
import { SwapCheck, judgeWayBack } from '#lib/state/loans/swapCheck.svelte.js';

/**
 * A form's check of its leverage swap against the oracle: the judgement of
 * the quote on screen, and an acceptance that is of the loss it was given for.
 */

const E18 = 10n ** 18n;
const PRICE = 2000n * E18;

// The quote on screen, set by the test: 1 of the collateral, sold for `bold`
const quote = $state({
	swap: null as {
		sells: boolean;
		collateral: bigint;
		bold: bigint;
		price: bigint | null;
		oracleFailed?: boolean;
	} | null
});

function create() {
	quote.swap = null;
	return showModel(() => new SwapCheck(() => quote.swap));
}

/** A sale of 1 of the collateral, worth 2,000, that gives up `percent` of it (in hundredths of a percent) */
function sellGivingUp(hundredths: bigint) {
	quote.swap = {
		sells: true,
		collateral: E18,
		bold: (2000n * E18 * (10_000n - hundredths)) / 10_000n,
		price: PRICE
	};
	flushSync();
}

// A leveraged loan holds no BOLD: it is left by selling collateral back
describe('judgeWayBack', () => {
	it('judges the sale of the collateral bought, at what the exchange would pay for it now', () => {
		// 1.6 of the collateral, worth 3,200, for 584 BOLD: mainnet's rETH pool
		// on 2026-12-20, which sold the same 1.6 at 0.9% over the oracle
		expect(
			judgeWayBack({ flashLoanAmount: (16n * E18) / 10n, saleBack: 584n * E18 }, PRICE)
		).toEqual({
			collateral: (16n * E18) / 10n,
			bold: 584n * E18,
			oracleValue: 3200n * E18,
			loss: (8175n * E18) / 10_000n,
			level: 'severe'
		});
	});

	it('finds a sale at the oracle value fair, and one the exchange can’t fill a loss of all of it', () => {
		expect(judgeWayBack({ flashLoanAmount: E18, saleBack: 2000n * E18 }, PRICE)).toMatchObject({
			loss: 0n,
			level: 'fair'
		});
		expect(judgeWayBack({ flashLoanAmount: E18, saleBack: 0n }, PRICE)).toMatchObject({
			loss: E18,
			level: 'severe'
		});
	});

	it('judges nothing without a quote, for a lever down (which is the sale), or without a price', () => {
		expect(judgeWayBack(null, PRICE)).toBeNull();
		expect(judgeWayBack({ flashLoanAmount: E18, saleBack: null }, PRICE)).toBeNull();
		expect(judgeWayBack({ flashLoanAmount: E18, saleBack: 584n * E18 }, null)).toBeNull();
		expect(judgeWayBack({ flashLoanAmount: E18, saleBack: 584n * E18 }, undefined)).toBeNull();
	});
});

describe('SwapCheck', () => {
	it('judges nothing, and lets nothing be sent, without a quote or without a price', () => {
		const check = create();
		expect(check.judged).toBeNull();
		expect(check.allowsSubmit).toBe(false);
		expect(check.inWords).toBeNull();

		quote.swap = { sells: true, collateral: E18, bold: 1990n * E18, price: null };
		flushSync();
		expect(check.judged).toBeNull();
		expect(check.allowsSubmit).toBe(false);
	});

	it('holds the amounts with the judgement, and says it in words', () => {
		const check = create();
		sellGivingUp(145n);

		expect(check.judged).toEqual({
			sells: true,
			collateral: E18,
			bold: 1971n * E18,
			oracleValue: 2000n * E18,
			loss: (145n * E18) / 10_000n,
			level: 'notable'
		});
		expect(check.inWords).toBe('1.45% worse');

		quote.swap = { sells: false, collateral: E18, bold: 1975n * E18, price: PRICE };
		flushSync();
		expect(check.inWords).toBe('1.25% better');
	});

	it('lets a swap under 5% be sent with nothing accepted', () => {
		const check = create();
		sellGivingUp(20n);
		expect(check.allowsSubmit).toBe(true);
		sellGivingUp(499n);
		expect(check.allowsSubmit).toBe(true);
	});

	it('lets a swap of 5% or more be sent only once it is accepted', () => {
		const check = create();
		sellGivingUp(500n);
		expect(check.allowsSubmit).toBe(false);
		expect(check.accepted).toBe(false);

		check.accept(true);
		expect(check.accepted).toBe(true);
		expect(check.allowsSubmit).toBe(true);

		check.accept(false);
		expect(check.accepted).toBe(false);
		expect(check.allowsSubmit).toBe(false);
	});

	it('lets a swap whose oracle has failed be sent only once it is accepted, however fair it looks', () => {
		const check = create();
		quote.swap = {
			sells: true,
			collateral: E18,
			bold: 2100n * E18,
			price: PRICE,
			oracleFailed: true
		};
		flushSync();
		expect(check.allowsSubmit).toBe(false);

		check.accept(true);
		expect(check.allowsSubmit).toBe(true);
	});

	it('keeps an acceptance for about the loss it was given for, and asks again for a worse one', () => {
		const check = create();
		sellGivingUp(2000n);
		check.accept(true);

		// A block later the pool pays a little less, or more
		sellGivingUp(2099n);
		expect(check.accepted).toBe(true);
		sellGivingUp(1500n);
		expect(check.accepted).toBe(true);
		expect(check.allowsSubmit).toBe(true);

		// 1% of the oracle value worse than what was accepted is another swap
		sellGivingUp(2100n);
		expect(check.accepted).toBe(false);
		expect(check.allowsSubmit).toBe(false);
	});

	it('judges a quote taken again by the acceptance already given', () => {
		const check = create();
		sellGivingUp(2000n);
		check.accept(true);

		expect(check.allows({ loss: (2050n * E18) / 10_000n, level: 'severe' })).toBe(true);
		expect(check.allows({ loss: (3000n * E18) / 10_000n, level: 'severe' })).toBe(false);
		expect(check.allows({ loss: (300n * E18) / 10_000n, level: 'notable' })).toBe(true);
		expect(check.allows(null)).toBe(false);
	});

	it('accepts nothing once the flow is done', () => {
		const check = create();
		sellGivingUp(2000n);
		check.accept(true);

		check.reset();
		expect(check.accepted).toBe(false);
		expect(check.allowsSubmit).toBe(false);
	});

	it('accepts nothing while there is no judged quote to accept', () => {
		const check = create();
		check.accept(true);
		sellGivingUp(2000n);

		expect(check.accepted).toBe(false);
	});
});
