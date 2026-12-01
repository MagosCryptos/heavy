import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../../mocks/show.svelte.js';
import { WAD, makeScope } from '../../../../mocks/loanFixtures.js';

/**
 * The Close tab's form (its page is tested through the DOM): when a close may
 * be started, and what it says when the chain has moved since the page read it.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const latest = vi.hoisted(() => ({
	recordedDebt: 10_000n * 10n ** 18n,
	accruedInterest: 5n * 10n ** 18n,
	accruedBatchManagementFee: 0n,
	redistBoldDebtGain: 0n,
	entireDebt: 10_005n * 10n ** 18n,
	entireColl: 10n * 10n ** 18n
}));
const freshBoldBalance = vi.hoisted(() => vi.fn());
const quoteCloseFromCollateral = vi.hoisted(() => vi.fn());

vi.mock('#lib/state/index.js', () => ({
	// The BOLD the wallet holds as the page reads it, and as the chain says
	// when the close is prepared
	wallet: { boldBalance: 50_000n * 10n ** 18n, freshBoldBalance: freshBoldBalance },
	prices: { getPrice: () => 2000 },
	shutdown: { isBranchShutdown: () => false },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/state/models/loan/latestTrove.svelte.js', () => ({
	latestTroveData: () => ({ current: latest, freshValue: async () => latest })
}));
vi.mock('#lib/state/models/loan/leverageQuotes.js', () => ({ quoteCloseFromCollateral }));

const { CloseLoanForm } = await import('#lib/state/models/loan/closeLoan.svelte.js');

const scope = $state(makeScope());

function create() {
	return showModel(() => new CloseLoanForm(() => scope));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	Object.assign(scope, makeScope());
	freshBoldBalance.mockReset();
	quoteCloseFromCollateral.mockReset();
});

describe('CloseLoanForm', () => {
	describe('whether a close may be started', () => {
		it('waits for the confirmation', () => {
			const form = create();
			expect(form.canClose).toBe(false);

			form.confirmed = true;
			flushSync();
			expect(form.canClose).toBe(true);
		});

		// The page shows the flash-loan limit and what the close returns
		// whichever way it is paid: showing them must not ask for a quote
		it('takes no quote for a close paid from the wallet', async () => {
			freshBoldBalance.mockResolvedValue(10_000n * WAD);
			const form = showModel(
				() => new CloseLoanForm(() => scope),
				(shown) => [shown.flashLoanLimit, shown.collateralToReceive, shown.canClose]
			);
			form.confirmed = true;
			flushSync();
			await settle();

			expect(form.repayFromCollateral).toBe(false);
			expect(form.canClose).toBe(true);
			expect(quoteCloseFromCollateral).not.toHaveBeenCalled();
		});

		// Closing from the collateral sells some of it for the debt, which only
		// the exchange's quote says how much
		it('waits for the collateral quote when repaying from collateral', async () => {
			let landQuote!: (value: unknown) => void;
			quoteCloseFromCollateral.mockReturnValue(new Promise((resolve) => (landQuote = resolve)));
			scope.mode = 'multiply';
			scope.leverable = true;
			const form = create();
			form.confirmed = true;
			flushSync();

			expect(form.repayFromCollateral).toBe(true);
			expect(form.canClose).toBe(false);

			landQuote({ flashLoanAmount: 5n * WAD, minCollateral: 5n * WAD });
			await vi.waitFor(() => expect(form.canClose).toBe(true));
			// Exact, for the amount shown
			expect(form.collateralToReceive).toBe(5n * WAD);
			form.setRepayFromCollateral(false);
			flushSync();
			expect(form.collateralToReceive).toBe(10n * WAD);
		});

		it('is refused when the debt is worth more than the collateral', async () => {
			quoteCloseFromCollateral.mockResolvedValue('unviable');
			scope.mode = 'multiply';
			scope.leverable = true;
			const form = create();
			form.confirmed = true;
			await vi.waitFor(() => expect(form.quoteState).toBe('unviable'));

			expect(form.canClose).toBe(false);
		});

		it('is refused when Balancer can’t lend the collateral it sells, and says what it holds', async () => {
			const { FlashLoanTooLargeError } = await import('#lib/internals/leverage/flashLoans.js');
			quoteCloseFromCollateral.mockRejectedValue(new FlashLoanTooLargeError(2n * WAD));
			scope.mode = 'multiply';
			scope.leverable = true;
			const form = create();
			form.confirmed = true;
			await vi.waitFor(() => expect(form.quoteState).toBe('flashLoanTooLarge'));

			expect(form.flashLoanLimit).toBe(2n * WAD);
			expect(form.canClose).toBe(false);
		});

		it('lets the user choose how to repay, whatever the loan is shown as', () => {
			scope.mode = 'multiply';
			scope.leverable = true;
			const form = create();
			expect(form.repayFromCollateral).toBe(true);

			form.setRepayFromCollateral(false);
			flushSync();
			expect(form.repayFromCollateral).toBe(false);
		});
	});

	describe('preparing the close', () => {
		it('asks the wallet to hold the debt as it is now, plus 0.1%', async () => {
			const form = create();
			form.confirmed = true;
			// The debt now is 10,005 BOLD; 0.1% more is 10,015.005
			freshBoldBalance.mockResolvedValue(10_015n * WAD);

			expect(await form.prepare(ACCOUNT)).toBeNull();
			expect(form.closeError).toContain('no longer holds enough BOLD');

			freshBoldBalance.mockResolvedValue(10_016n * WAD);
			expect(await form.prepare(ACCOUNT)).toMatchObject({
				kind: 'wallet',
				request: { flowId: 'closeTrove', troveId: '123' }
			});
		});

		it('forgets an earlier refusal when it goes again', async () => {
			const form = create();
			freshBoldBalance.mockResolvedValue(0n);
			await form.prepare(ACCOUNT);
			expect(form.closeError).not.toBe('');

			freshBoldBalance.mockResolvedValue(50_000n * WAD);
			await form.prepare(ACCOUNT);
			expect(form.closeError).toBe('');
		});

		it('re-quotes the collateral close, and sends what the quote leaves', async () => {
			quoteCloseFromCollateral.mockResolvedValue({
				flashLoanAmount: 4n * WAD,
				minCollateral: 6n * WAD
			});
			scope.mode = 'multiply';
			scope.leverable = true;
			const form = create();
			await settle();

			const closing = await form.prepare(ACCOUNT);

			expect(quoteCloseFromCollateral).toHaveBeenLastCalledWith(
				latest.entireDebt,
				latest.entireColl,
				0
			);
			expect(closing).toMatchObject({
				kind: 'collateral',
				request: {
					flowId: 'closeLeverage',
					flashLoanAmount: 4n * WAD,
					minCollateralAmount: 6n * WAD
				}
			});
		});
	});
});
