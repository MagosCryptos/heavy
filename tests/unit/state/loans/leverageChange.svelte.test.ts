import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../mocks/show.svelte.js';
import { WAD, makeLoan, makeRethTrove, makeScope, makeTrove } from '../../../mocks/loanFixtures.js';

/**
 * The Leverage tab's form (its page is tested through the DOM): the slider
 * follows the position until it is moved, and the request is the quote's.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const wallet = vi.hoisted(() => ({ isConnected: true }));

vi.mock('#lib/state/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000, getRawPrice: () => 2000n * 10n ** 18n },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/state/loans/upfrontFee.svelte.js', () => ({
	valueOfPredictedUpfrontFee: () => ({ current: null })
}));

// The quote the swap would give, set by the test
const quote = $state({
	current: null as unknown,
	loading: false,
	noLiquidity: false,
	unavailable: false
});
vi.mock('#lib/state/loans/leverageQuotes.js', async (importOriginal) => ({
	...(await importOriginal<object>()),
	leverageChangeQuote: () => quote
}));

const { LeverageChangeForm } = await import('#lib/state/loans/leverageChange.svelte.js');

const scope = $state(makeScope(undefined, { leverable: true }));

function create() {
	return showModel(() => new LeverageChangeForm(() => scope));
}

const quoteFor = (direction: 'up' | 'down', boldAmount: bigint, flashLoanAmount: bigint) => ({
	branchId: scope.loan.branchId,
	troveId: '123',
	direction,
	flashLoanAmount,
	boldAmount,
	priceImpact: 0.002,
	// What the exchange would pay for the collateral a lever up buys: its oracle value
	saleBack: direction === 'up' ? flashLoanAmount * 2000n : null
});

beforeEach(() => {
	Object.assign(scope, makeScope(undefined, { leverable: true }));
	quote.current = null;
	wallet.isConnected = true;
});

describe('LeverageChangeForm', () => {
	describe('the slider', () => {
		it('starts at the position’s own leverage, which is 2x here', () => {
			const form = create();

			expect(form.currentLeverage).toBe(2);
			expect(form.targetLeverage).toBe(2);
		});

		it('follows the position until the user has moved it', () => {
			const form = create();
			scope.trove = makeTrove({ debt: 12_000n * WAD });
			scope.loan = makeLoan(scope.trove);
			flushSync();
			expect(form.currentLeverage).toBe(2.5);
			expect(form.targetLeverage).toBe(2.5);

			form.markAdjusted();
			form.targetLeverage = 3;
			scope.trove = makeTrove({ debt: 14_000n * WAD });
			scope.loan = makeLoan(scope.trove);
			flushSync();
			expect(form.targetLeverage).toBe(3);
		});

		it('stays where a typed liquidation price put it', () => {
			const form = create();
			form.setTarget(3);
			scope.trove = makeTrove({ debt: 12_000n * WAD });
			scope.loan = makeLoan(scope.trove);
			flushSync();

			expect(form.targetLeverage).toBe(3);
		});

		it('follows the position again once a change is confirmed', () => {
			const form = create();
			form.setTarget(3);
			form.reset();
			scope.trove = makeTrove({ debt: 12_000n * WAD });
			scope.loan = makeLoan(scope.trove);
			flushSync();

			expect(form.targetLeverage).toBe(2.5);
		});
	});

	describe('the request', () => {
		it('borrows what the quote says to buy the flash-loaned collateral when levering up', () => {
			Object.assign(scope, makeScope(makeRethTrove(), { leverable: true }));
			const form = create();
			form.setTarget(2.5);
			quote.current = quoteFor('up', 5_000n * WAD, (5n * WAD) / 2n);
			flushSync();

			const sent = form.request(ACCOUNT);

			expect(sent?.request).toMatchObject({
				recipeId: 'updateLeverage',
				branchId: 2,
				direction: 'up',
				flashLoanAmount: (5n * WAD) / 2n,
				boldAmount: 5_000n * WAD
			});
			expect(sent?.review.map((row) => row.label)).toEqual([
				'Collateral',
				'Debt',
				'Price impact',
				'Swap vs oracle price',
				'Left over from the swap',
				'Loan to value',
				'Liquidation price'
			]);
		});

		it('asks for at least the quoted BOLD when levering down, and calls the debt a ceiling', () => {
			Object.assign(scope, makeScope(makeRethTrove(), { leverable: true }));
			const form = create();
			form.setTarget(1.5);
			quote.current = quoteFor('down', 2_500n * WAD, (5n * WAD) / 4n);
			flushSync();

			const sent = form.request(ACCOUNT);

			expect(sent?.request).toMatchObject({
				branchId: 2,
				direction: 'down',
				flashLoanAmount: (5n * WAD) / 4n,
				minBoldAmount: 2_500n * WAD
			});
			expect(sent?.review[1]?.label).toBe('Debt, at most');
			// All that the sale returns repays the debt
			expect(sent?.review.map((row) => row.label)).not.toContain('Left over from the swap');
		});

		it('may be sent once the quote is in, and not before', () => {
			const form = create();
			form.setTarget(2.5);
			flushSync();
			expect(form.isValid).toBe(false);

			quote.current = quoteFor('up', 5_000n * WAD, (5n * WAD) / 2n);
			flushSync();
			expect(form.isValid).toBe(true);
		});

		// The zapper swaps at whatever the pool quotes, so the form holds the quote
		// to the oracle: a sale that gives up 5% or more is sent only once accepted
		it('holds back a lever down that gives up 5% of what it sells until that is accepted', () => {
			const form = create();
			form.setTarget(1.5);
			// 1.25 ETH is worth 2,500: sold for 2,300 it gives up 8%
			quote.current = quoteFor('down', 2_300n * WAD, (5n * WAD) / 4n);
			flushSync();
			expect(form.swap.judged).toMatchObject({ level: 'severe', oracleValue: 2_500n * WAD });
			expect(form.isValid).toBe(false);
			expect(form.request(ACCOUNT)).toBeNull();

			form.swap.accept(true);
			expect(form.isValid).toBe(true);
			expect(form.request(ACCOUNT)?.request).toMatchObject({ minBoldAmount: 2_300n * WAD });
		});

		it('asks again when the quote, taken again, gives up more than was accepted', () => {
			const form = create();
			form.setTarget(1.5);
			quote.current = quoteFor('down', 2_300n * WAD, (5n * WAD) / 4n);
			flushSync();
			form.swap.accept(true);
			expect(form.isValid).toBe(true);

			// The pool has been drained since: 1,500 BOLD for the same 1.25 ETH
			quote.current = quoteFor('down', 1_500n * WAD, (5n * WAD) / 4n);
			flushSync();
			expect(form.swap.accepted).toBe(false);
			expect(form.isValid).toBe(false);
		});

		it('refuses a lever down sold for less than the loan owes per unit, accepted or not', () => {
			const form = create();
			form.setTarget(1.5);
			// The loan owes 1,000 BOLD per ETH: 1.25 ETH sold for 1,250 leaves the LTV where it is
			quote.current = quoteFor('down', 1_250n * WAD, (5n * WAD) / 4n);
			flushSync();
			form.swap.accept(true);

			expect(form.raisesLtv).toBe(true);
			expect(form.showsSwapLoss).toBe(false);
			expect(form.isValid).toBe(false);

			quote.current = quoteFor('down', 1_250n * WAD + 1n, (5n * WAD) / 4n);
			flushSync();
			form.swap.accept(true);
			expect(form.raisesLtv).toBe(false);
			expect(form.isValid).toBe(true);
		});

		// The rule is the sale's: a purchase is judged against the oracle alone
		it('does not hold a lever up to the rule of a sale', () => {
			scope.trove = makeTrove({ debt: 15_000n * WAD });
			scope.loan = makeLoan(scope.trove);
			const form = create();
			form.setTarget(5);
			// The loan owes 1,500 BOLD per ETH, and the pool sells 2.5 ETH at 1,400 each
			quote.current = quoteFor('up', 3_500n * WAD, (5n * WAD) / 2n);
			flushSync();

			expect(form.raisesLtv).toBe(false);
			expect(form.isValid).toBe(true);
		});

		// The way back from a lever up is the sale of what it buys; a lever down is that sale
		it('judges what selling back the collateral a lever up buys would give up, and nothing for a lever down', () => {
			const form = create();
			form.setTarget(3);
			// 5 ETH bought, worth 10,000, which the exchange would pay 9,000 for now
			quote.current = { ...quoteFor('up', 10_050n * WAD, 5n * WAD), saleBack: 9000n * WAD };
			flushSync();
			expect(form.wayBack).toMatchObject({
				collateral: 5n * WAD,
				bold: 9000n * WAD,
				loss: WAD / 10n,
				level: 'severe'
			});
			// A warning: it holds nothing back
			expect(form.isValid).toBe(true);

			form.setTarget(1.5);
			quote.current = quoteFor('down', 4990n * WAD, (5n * WAD) / 2n);
			flushSync();
			expect(form.wayBack).toBeNull();
		});

		// BorrowerOperations stops a repayment at 2,000 BOLD of debt instead of
		// refusing it, so the change would land elsewhere than the slider says
		it('takes a lever down to the minimum debt, and refuses one past it, showing where it stops', () => {
			const form = create();
			form.setTarget(1.2);
			quote.current = quoteFor('down', 8_000n * WAD, 4n * WAD);
			flushSync();
			expect(form.hitsMinDebtFloor).toBe(false);
			expect(form.request(ACCOUNT)?.request).toMatchObject({ minBoldAmount: 8_000n * WAD });

			quote.current = quoteFor('down', 8_000n * WAD + 1n, 4n * WAD);
			flushSync();
			expect(form.hitsMinDebtFloor).toBe(true);
			expect(form.projectedDebtValue).toBe(2_000);
			expect(form.request(ACCOUNT)).toBeNull();
		});

		it('forgets the acceptance once the change is confirmed', () => {
			const form = create();
			form.setTarget(1.5);
			quote.current = quoteFor('down', 2_300n * WAD, (5n * WAD) / 4n);
			flushSync();
			form.swap.accept(true);

			form.reset();
			expect(form.swap.accepted).toBe(false);
		});

		it('lands at the leverage the quote gives, which is the target only at the oracle price', () => {
			const form = create();
			form.setTarget(1.5);
			flushSync();
			// Until the quote is in, the estimate at the oracle price: the target
			expect(form.projectedLeverage).toBeCloseTo(1.5, 10);

			// 7,700 BOLD against 8.75 ETH, worth 17,500: 17,500 / 9,800
			quote.current = quoteFor('down', 2_300n * WAD, (5n * WAD) / 4n);
			flushSync();
			expect(form.projectedLeverage).toBeCloseTo(17_500 / 9_800, 10);
		});

		it('sends nothing before the quote is in, or for a loan the zapper cannot lever', () => {
			const form = create();
			form.setTarget(2.5);
			flushSync();
			expect(form.request(ACCOUNT)).toBeNull();

			quote.current = quoteFor('up', 5_000n * WAD, (5n * WAD) / 2n);
			scope.leverable = false;
			flushSync();
			expect(form.request(ACCOUNT)).toBeNull();
		});
	});
});
