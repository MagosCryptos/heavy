import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../mocks/show.svelte.js';
import { WAD, makeRethTrove, makeScope } from '../../../mocks/loanFixtures.js';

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
// The oracle's price as the prices object holds it; undefined when it has none
const price = vi.hoisted(() => ({
	wei: (2000n * 10n ** 18n) as bigint | undefined,
	/** The collaterals whose oracle has failed */
	failed: [] as string[]
}));
const branch = vi.hoisted(() => ({ shutDown: false }));
const freshBoldBalance = vi.hoisted(() => vi.fn());
const quoteCloseFromCollateral = vi.hoisted(() => vi.fn());

vi.mock('#lib/state/index.js', () => ({
	// The BOLD the wallet holds as the page reads it, and as the chain says
	// when the close is prepared
	wallet: { boldBalance: 50_000n * 10n ** 18n, freshBoldBalance: freshBoldBalance },
	prices: {
		getPrice: () => 2000,
		getRawPrice: () => price.wei,
		oracleFailed: (symbol: string) => price.failed.includes(symbol)
	},
	shutdown: { isBranchShutdown: () => branch.shutDown },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/state/loans/latestTrove.svelte.js', () => ({
	valueOfLatestTroveData: () => ({ current: latest, freshValue: async () => latest })
}));
vi.mock('#lib/state/loans/leverageQuotes.js', () => ({ quoteCloseFromCollateral }));

const { CloseLoanForm } = await import('#lib/state/loans/closeLoan.svelte.js');

const scope = $state(makeScope());

function create() {
	return showModel(() => new CloseLoanForm(() => scope));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	Object.assign(scope, makeScope());
	freshBoldBalance.mockReset();
	quoteCloseFromCollateral.mockReset();
	price.wei = 2000n * WAD;
	price.failed = [];
	branch.shutDown = false;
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

			landQuote({ flashLoanAmount: 5n * WAD, boldAmount: 10_010n * WAD, minCollateral: 5n * WAD });
			await vi.waitFor(() => expect(form.canClose).toBe(true));
			// Exact, for the amount shown
			expect(form.collateralToReceive).toBe(5n * WAD);
			form.setRepayFromCollateral(false);
			flushSync();
			expect(form.collateralToReceive).toBe(10n * WAD);
		});

		// Only a loan the leverage zapper receives can be closed that way: the
		// form quoted and enabled the close for any loan, and the recipe refused
		it.each([false, null])(
			'is not on offer while the zapper is %s for the loan, whatever was ticked',
			async (leverable) => {
				scope.mode = 'multiply';
				scope.leverable = leverable;
				const form = create();
				form.setRepayFromCollateral(true);
				form.confirmed = true;
				flushSync();
				await settle();

				expect(form.repayFromCollateral).toBe(false);
				expect(quoteCloseFromCollateral).not.toHaveBeenCalled();
				// Paid from the wallet, which holds the debt
				expect(form.canClose).toBe(true);

				// The tick stands once the zapper is known to be able to
				quoteCloseFromCollateral.mockReturnValue(new Promise(() => {}));
				scope.leverable = true;
				flushSync();
				expect(form.repayFromCollateral).toBe(true);
			}
		);

		it('is refused when the exchange can’t fill the swap, as a lack of liquidity', async () => {
			const { InsufficientLiquidityError } = await import('#lib/internals/leverage/quotes.js');
			quoteCloseFromCollateral.mockRejectedValue(new InsufficientLiquidityError());
			scope.mode = 'multiply';
			scope.leverable = true;
			const form = create();
			form.confirmed = true;
			await vi.waitFor(() => expect(form.quoteState).toBe('noLiquidity'));

			expect(form.canClose).toBe(false);
		});

		it('is refused when the exchange asks more collateral for the debt than the loan holds', async () => {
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
				request: { recipeId: 'closeTrove', troveId: '123' }
			});
		});

		it('asks for the debt and no more on a branch that has shut down', async () => {
			branch.shutDown = true;
			const form = create();
			form.confirmed = true;

			freshBoldBalance.mockResolvedValue(10_004n * WAD);
			expect(await form.prepare(ACCOUNT)).toBeNull();
			expect(form.closeError).toContain('it needs the debt as it is now. The figures');

			freshBoldBalance.mockResolvedValue(10_005n * WAD);
			expect(await form.prepare(ACCOUNT)).toMatchObject({ kind: 'wallet' });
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

		// The zapper sells at whatever the pool quotes, and nothing on chain holds
		// a close to the oracle: 1,224 ETH were quoted for a debt worth 573 of them
		describe('from collateral, judged on what its sale gives up', () => {
			// The debt is 10,005 BOLD: at $2,000, `sold` ETH for it
			const selling = (sold: bigint) => ({
				flashLoanAmount: sold,
				boldAmount: 10_010n * WAD,
				minCollateral: 10n * WAD - sold
			});
			async function closeFromCollateral(sold: bigint) {
				quoteCloseFromCollateral.mockResolvedValue(selling(sold));
				scope.mode = 'multiply';
				scope.leverable = true;
				const form = create();
				form.confirmed = true;
				await vi.waitFor(() => expect(form.swap.judged).not.toBeNull());
				return form;
			}

			it('starts a close whose sale is near the oracle value with nothing more to accept', async () => {
				// 5.05 ETH, worth 10,100, for 10,010 BOLD: 0.9% under
				const form = await closeFromCollateral((505n * WAD) / 100n);

				expect(form.swap.judged).toMatchObject({ level: 'fair', oracleValue: 10_100n * WAD });
				expect(form.canClose).toBe(true);
			});

			it('waits for the user to accept a sale that gives up 5% or more', async () => {
				// 6 ETH, worth 12,000, for 10,010 BOLD: 16.6% under
				const form = await closeFromCollateral(6n * WAD);
				expect(form.swap.judged?.level).toBe('severe');
				expect(form.canClose).toBe(false);

				form.swap.accept(true);
				expect(form.canClose).toBe(true);
				const closing = await form.prepare(ACCOUNT);
				expect(closing?.review).toContainEqual({
					label: 'Swap vs oracle price',
					value: '16.58% worse'
				});
			});

			it('asks nothing of a close paid from the wallet, which sells nothing', async () => {
				const form = await closeFromCollateral(6n * WAD);

				form.setRepayFromCollateral(false);
				flushSync();
				expect(form.swap.judged).toBeNull();
				expect(form.canClose).toBe(true);
			});

			it('refuses, as it is prepared, a sale that has got worse than the one accepted', async () => {
				const form = await closeFromCollateral(6n * WAD);
				form.swap.accept(true);

				// The pool was drained before the click: 8 ETH for the same debt, 37% under
				quoteCloseFromCollateral.mockResolvedValue(selling(8n * WAD));
				expect(await form.prepare(ACCOUNT)).toBeNull();
				expect(form.closeError).toContain('The exchange now takes more collateral for the debt');
			});

			it('refuses, as it is prepared, a sale that turned costly since the page quoted it', async () => {
				const form = await closeFromCollateral((505n * WAD) / 100n);
				expect(form.canClose).toBe(true);

				quoteCloseFromCollateral.mockResolvedValue(selling(6n * WAD));
				expect(await form.prepare(ACCOUNT)).toBeNull();
				expect(form.closeError).toContain('The exchange now takes more collateral for the debt');
			});

			// The price is then the protocol's fallback, for good: a leveraged loan
			// must still have a way out, on terms the user has compared themselves
			it('asks the user to compare the sale with the market once the oracle has failed', async () => {
				price.failed = [scope.loan.collateralSymbol];
				const form = await closeFromCollateral((505n * WAD) / 100n);
				expect(form.swap.judged?.level).toBe('unknown');
				expect(form.canClose).toBe(false);
				expect(await form.prepare(ACCOUNT)).toBeNull();

				form.swap.accept(true);
				expect(form.canClose).toBe(true);
				const closing = await form.prepare(ACCOUNT);
				// 10,010 BOLD for 5.05 ETH, and no word of the oracle's price
				expect(closing?.review).toContainEqual({
					label: 'Sold at (at least)',
					value: '1,982.18 BOLD for each ETH'
				});
				expect(closing?.review.map((row) => row.label)).not.toContain('Swap vs oracle price');
			});

			it('does not close from collateral without the oracle’s price to judge the sale by', async () => {
				price.wei = undefined;
				quoteCloseFromCollateral.mockResolvedValue(selling((505n * WAD) / 100n));
				scope.mode = 'multiply';
				scope.leverable = true;
				const form = create();
				form.confirmed = true;
				await vi.waitFor(() => expect(form.quoteState).toBe('idle'));
				await settle();

				expect(form.swap.judged).toBeNull();
				expect(form.canClose).toBe(false);
				expect(await form.prepare(ACCOUNT)).toBeNull();
				expect(form.closeError).toContain('price could not be read');
			});
		});

		it('re-quotes the collateral close, and sends what the quote leaves', async () => {
			quoteCloseFromCollateral.mockResolvedValue({
				flashLoanAmount: 4n * WAD,
				boldAmount: 10_010n * WAD,
				minCollateral: 6n * WAD
			});
			Object.assign(scope, makeScope(makeRethTrove(), { mode: 'multiply', leverable: true }));
			const form = create();
			await settle();

			const closing = await form.prepare(ACCOUNT);

			expect(quoteCloseFromCollateral).toHaveBeenLastCalledWith(
				latest.entireDebt,
				latest.entireColl,
				2
			);
			expect(closing).toMatchObject({
				kind: 'collateral',
				request: {
					recipeId: 'closeLeverage',
					branchId: 2,
					flashLoanAmount: 4n * WAD,
					minCollateralAmount: 6n * WAD
				}
			});
		});
	});
});
