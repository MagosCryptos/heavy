import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { WAD, makeLoan, makeScope, makeTrove } from '../../../mocks/loanFixtures.js';

/**
 * The Leverage tab's form (its page is tested through the DOM): the slider
 * follows the position until it is moved, and the request is the quote's.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const wallet = vi.hoisted(() => ({ isConnected: true }));

vi.mock('#lib/stores/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000, getRawPrice: () => 2000n * 10n ** 18n },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/models/loan/upfrontFee.svelte.js', () => ({
	predictedUpfrontFee: () => ({ current: null })
}));

// The quote the swap would give, set by the test
const quote = $state({
	current: null as unknown,
	loading: false,
	noLiquidity: false,
	unavailable: false
});
vi.mock('#lib/models/loan/leverageQuotes.js', () => ({ leverageChangeQuote: () => quote }));

const { LeverageChangeForm } = await import('#lib/models/loan/leverageChange.svelte.js');

const scope = $state(makeScope(undefined, { leverable: true }));
let destroy: (() => void) | undefined;

function create() {
	let form!: InstanceType<typeof LeverageChangeForm>;
	destroy = $effect.root(() => {
		form = new LeverageChangeForm(() => scope);
	});
	flushSync();
	return form;
}

const quoteFor = (direction: 'up' | 'down', boldAmount: bigint, flashLoanAmount: bigint) => ({
	branchId: 0,
	troveId: '123',
	direction,
	flashLoanAmount,
	boldAmount,
	priceImpact: 0.002
});

beforeEach(() => {
	Object.assign(scope, makeScope(undefined, { leverable: true }));
	quote.current = null;
	wallet.isConnected = true;
});

afterEach(() => {
	destroy?.();
	destroy = undefined;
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
			const form = create();
			form.setTarget(2.5);
			quote.current = quoteFor('up', 5_000n * WAD, (5n * WAD) / 2n);
			flushSync();

			const sent = form.request(ACCOUNT);

			expect(sent?.request).toMatchObject({
				flowId: 'updateLeverage',
				direction: 'up',
				flashLoanAmount: (5n * WAD) / 2n,
				boldAmount: 5_000n * WAD
			});
			expect(sent?.review.map((row) => row.label)).toEqual([
				'Collateral',
				'Debt',
				'Price impact',
				'Loan to value',
				'Liquidation price'
			]);
		});

		it('asks for at least the quoted BOLD when levering down, and calls the debt a ceiling', () => {
			const form = create();
			form.setTarget(1.5);
			quote.current = quoteFor('down', 2_500n * WAD, (5n * WAD) / 4n);
			flushSync();

			const sent = form.request(ACCOUNT);

			expect(sent?.request).toMatchObject({
				direction: 'down',
				flashLoanAmount: (5n * WAD) / 4n,
				minBoldAmount: 2_500n * WAD
			});
			expect(sent?.review[1]?.label).toBe('Debt, at most');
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
