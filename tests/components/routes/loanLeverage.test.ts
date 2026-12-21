import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { flushSync } from 'svelte';
import type { BranchId, Loan } from '#lib/types/index.js';
import type { LoanView } from '#lib/state/loans/loanView.js';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The loan leverage tab sizes the flash loan from the trove's exact amounts,
 * quotes the swap as the slider moves, and previews the position from that
 * quote. Submit sends the quote on screen, which was taken for this loan
 * and this change.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const E18 = 10n ** 18n;

// 10 ETH against 10,000 BOLD at $2,000: 2x
function makeTrove(overrides: Partial<Loan> = {}): Loan {
	return {
		id: '0:123',
		troveId: '123',
		collateralIndex: 0,
		collateralSymbol: 'ETH',
		status: 'active',
		deposit: 10n * E18,
		debt: 10_000n * E18,
		interestRate: 55_000000000000000n,
		interestRatePercent: 5.5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: true,
		isZombie: false,
		lastInterestRateAdjTime: 0n,
		figures: 'live',
		redemptions: null,
		...overrides
	};
}

function makeLoan(trove: Loan): LoanView {
	return {
		id: trove.id,
		troveId: trove.troveId,
		branchId: trove.collateralIndex as BranchId,
		collateralSymbol: trove.collateralSymbol,
		collateralAmount: Number(trove.deposit) / 1e18,
		debtAmount: Number(trove.debt) / 1e18,
		interestRate: trove.interestRatePercent,
		batchManager: null,
		ltv: 50,
		liquidationPrice: 1100,
		riskLevel: 'low'
	};
}

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockQuoteLeverageChange: ReturnType<typeof vi.fn>;
// What the exchange would pay now for the collateral a lever up buys
let mockQuoteSaleBack: ReturnType<typeof vi.fn>;
// The ETH price (null = none); the oracle's raw price is read apart from it
let livePrice: number | null;
let rawPrice: bigint | null;
// The branch's totals in the safety-mode state object; null = never read
let branchTotals: BranchTotals | null;

let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

// The quote waits for the slider to rest (INPUT_DEBOUNCE_MS)
const QUOTE_WAIT = { timeout: 3000 };

async function mountPage(trove = makeTrove(), context: Record<string, unknown> = {}) {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/loan/leverage/+page.svelte')).default;
	const LoanContextHost = (await import('../../mocks/LoanContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(LoanContextHost, {
		target,
		props: {
			Page,
			flowContext: standInFlowContext(mockStartFlow),
			context: {
				trove,
				loan: makeLoan(trove),
				leverable: true,
				leverableFailed: false,
				retryLeverable: vi.fn(),
				liveFigures: true,
				...context
			}
		}
	});

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

function setLeverage(target: HTMLElement, value: string) {
	const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;
	slider.value = value;
	slider.dispatchEvent(new Event('input', { bubbles: true }));
	flushSync();
}

function adjustButton(target: HTMLElement) {
	return [...target.querySelectorAll('button')].find((el) =>
		/^(Increase|Decrease) to|^Adjust Leverage|^Quoting/.test(el.textContent?.trim() ?? '')
	) as HTMLButtonElement;
}

// A row of the before → after preview: its value after the change, or before it
function stat(target: HTMLElement, label: string, part: 'after' | 'before' = 'after') {
	const row = [...target.querySelectorAll('.value-update')].find((el) =>
		el.querySelector('.label')?.textContent?.trim().startsWith(label)
	);
	return row?.querySelector(`.${part}`)?.textContent?.replace(/\s+/g, ' ').trim();
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('loan leverage page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockQuoteLeverageChange = vi.fn();
		// Its oracle value, at the $2,000 the price mock holds
		mockQuoteSaleBack = vi.fn(async (collateral: bigint) => collateral * 2000n);
		branchTotals = null;
		livePrice = 2000;
		rawPrice = 2000n * E18;

		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						isConnected: true,
						chainId: 1,
						connect: vi.fn(),
						onContextChange: () => () => {}
					},
					prices: { getPrice: () => livePrice, getRawPrice: () => rawPrice },
					troves: { refreshLive: vi.fn() },
					safetyMode: { getBranchTotals: () => branchTotals }
				}) satisfies StateMock
		);

		vi.doMock('#lib/internals/troves/fees.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
			predictAdjustTroveUpfrontFee: vi.fn().mockResolvedValue(0n)
		}));

		vi.doMock('#lib/internals/leverage/quotes.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/leverage/quotes.js')>()),
			quoteLeverageChange: mockQuoteLeverageChange,
			quoteSaleBack: mockQuoteSaleBack
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// The flash loan is sized from the loan's debt and collateral, which were
	// the subgraph's when an on-chain refresh had failed
	it(
		'waits for the loan’s on-chain figures before a leverage change can be submitted',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({
				boldAmount: (38_000n * E18 * 101n) / 100n,
				priceImpact: 0.006
			});
			const change = async (target: HTMLElement) => {
				setLeverage(target, '5.8');
				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('48,380.00 BOLD'), QUOTE_WAIT);
				target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			};

			const stale = await mountPage(makeTrove(), { liveFigures: false });
			await change(stale);
			await tick();
			expect(adjustButton(stale).disabled).toBe(true);
			cleanup?.();

			const live = await mountPage();
			await change(live);
			await vi.waitFor(() => expect(adjustButton(live).disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	// The loan's figures are read again by the troves state object
	// (troves-state.test.ts), which the flow names; what is left on this page
	// is the form
	it(
		'goes back to the loan’s own leverage, and asks to confirm again, once a change is confirmed',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({
				boldAmount: (38_000n * E18 * 101n) / 100n,
				priceImpact: 0.006
			});
			const target = await mountPage();
			setLeverage(target, '5.8');
			await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('48,380.00 BOLD'), QUOTE_WAIT);
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));
			adjustButton(target).click();
			await tick();
			expect(mockStartFlow).toHaveBeenCalledTimes(1);

			const targetText = () => target.querySelector('.adjust-header .value')!.textContent;
			expect(targetText()).toBe('5.8x');
			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() => expect(targetText()).not.toBe('5.8x'));
			expect(adjustButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it; and until it returns a second click would
	// start a second flow
	describe('starting the flow', () => {
		async function ready() {
			mockQuoteLeverageChange.mockResolvedValue({
				boldAmount: (38_000n * E18 * 101n) / 100n,
				priceImpact: 0.006
			});
			const target = await mountPage();
			setLeverage(target, '5.8');
			await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('48,380.00 BOLD'), QUOTE_WAIT);
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));
			return target;
		}

		it(
			'says why the flow could not be prepared, and goes again',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				mockStartFlow.mockRejectedValueOnce(new Error('allowance read failed'));
				const target = await ready();

				adjustButton(target).click();
				await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: allowance read failed'
				);
				expect(
					[...target.querySelectorAll('button')].find((el) =>
						/^(Processing|Increase to)/.test(el.textContent?.trim() ?? '')
					)!.disabled
				).toBe(false);

				adjustButton(target).click();
				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'disables the button and says Processing while the flow starts',
			async () => {
				let release!: (started: boolean) => void;
				mockStartFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await ready();

				adjustButton(target).click();
				await vi.waitFor(() =>
					expect(
						[...target.querySelectorAll('button')].find((el) =>
							/^(Processing|Increase to)/.test(el.textContent?.trim() ?? '')
						)!.disabled
					).toBe(true)
				);
				expect(
					[...target.querySelectorAll('button')].find((el) =>
						/^(Processing|Increase to)/.test(el.textContent?.trim() ?? '')
					)!.textContent
				).toContain('Processing...');

				release(true);
				await vi.waitFor(() =>
					expect(
						[...target.querySelectorAll('button')].find((el) =>
							/^(Processing|Increase to)/.test(el.textContent?.trim() ?? '')
						)!.disabled
					).toBe(false)
				);
				expect(
					[...target.querySelectorAll('button')].find((el) =>
						/^(Processing|Increase to)/.test(el.textContent?.trim() ?? '')
					)!.textContent
				).toContain('Increase to');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The flash loan was sized from the price rebuilt out of its display
	// float, which has 17 significant digits to the oracle's 22
	it(
		'sizes the flash loan from the oracle’s exact price',
		async () => {
			const RAW_PRICE = 2_000_123_456_789_012_345_678n;
			const { prices } = await import('#lib/state/index.js');
			prices.getPrice = () => Number(RAW_PRICE) / 1e18;
			prices.getRawPrice = () => RAW_PRICE;
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 38_000n * E18, priceImpact: 0 });

			const target = await mountPage();
			setLeverage(target, '5.8');
			await vi.waitFor(() => expect(mockQuoteLeverageChange).toHaveBeenCalled(), QUOTE_WAIT);

			// 5.8 × the equity at that price, less the 10 ETH it holds
			const equity = (10n * E18 * RAW_PRICE) / E18 - 10_000n * E18;
			const flashLoan = (58n * 10n ** 17n * equity) / RAW_PRICE - 10n * E18;
			expect(mockQuoteLeverageChange).toHaveBeenLastCalledWith('up', flashLoan, 0);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The tab previewed at the oracle price and had no acknowledgment gate,
	// so a lever-up the quote put past the limit went through unannounced
	it(
		'previews the debt the quote adds, and asks to acknowledge the risk it brings',
		async () => {
			// 2x to 5.8x: 19 ETH more, 38,000 BOLD at the oracle, LTV 82.76%, under
			// the 83.33% limit. The exchange quotes 1% more: LTV 83.41%.
			const quotedBold = (38_000n * E18 * 101n) / 100n;
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: quotedBold, priceImpact: 0.006 });

			const target = await mountPage();
			setLeverage(target, '5.8');

			await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('48,380.00 BOLD'), QUOTE_WAIT);
			expect(mockQuoteLeverageChange).toHaveBeenLastCalledWith('up', 19n * E18, 0);
			expect(stat(target, 'Price Impact')).toBe('0.60 %');
			expect(target.textContent).toContain('I understand the liquidation risk');
			expect(adjustButton(target).disabled).toBe(true);

			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));

			const quotes = mockQuoteLeverageChange.mock.calls.length;
			adjustButton(target).click();
			await tick();

			expect(mockStartFlow).toHaveBeenCalledTimes(1);
			const request = mockStartFlow.mock.calls[0]![0];
			expect(request).toMatchObject({
				account: ACCOUNT,
				branchId: 0,
				troveId: '123',
				direction: 'up',
				flashLoanAmount: 19n * E18,
				boldAmount: quotedBold
			});
			expect(mockStartFlow.mock.calls[0]![1].review).toEqual([
				{ label: 'Collateral', value: '10.0000 → 29.0000 ETH' },
				{ label: 'Debt', value: '10,000.00 → 48,380.00 BOLD' },
				{ label: 'Price impact', value: '0.60%' },
				{ label: 'Swap vs oracle price', value: '1.00% worse' },
				// The zapper unwraps none of it, and no page shows a WETH balance
				{ label: 'Left over from the swap', value: 'Returned to your wallet as WETH' },
				{ label: 'Loan to value', value: '83.4%' },
				{ label: 'Liquidation price', value: '$1,835.10' }
			]);
			expect(mockQuoteLeverageChange.mock.calls.length).toBe(quotes);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A lever up buys collateral the loan can only shed by selling it back
	// through the same exchange: the tab quoted the purchase alone
	describe('the way back, quoted beside a lever up', () => {
		it(
			'shows what selling the collateral bought would give up now, and warns from 5%',
			async () => {
				// 2x to 3x buys 5 ETH, worth $10,000, which the exchange would pay 9,000 BOLD for
				mockQuoteSaleBack.mockResolvedValue(9000n * E18);
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 10_050n * E18, priceImpact: 0 });
				const target = await mountPage();
				setLeverage(target, '3');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('20,050.00 BOLD'), QUOTE_WAIT);
				expect(mockQuoteSaleBack).toHaveBeenLastCalledWith(5n * E18, 0);
				expect(stat(target, 'Selling It Back vs Oracle Price')).toBe('10.00 % worse');
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					'Right now the exchange would pay 9,000.00 BOLD for the 5.0000 ETH this swap buys, worth $ 10,000.00 at the oracle price: 10.00 % less.'
				);
				// A warning: the change may be sent
				await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says nothing more while the collateral sells back within 5% of the oracle',
			async () => {
				mockQuoteSaleBack.mockResolvedValue(9600n * E18);
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 10_050n * E18, priceImpact: 0 });
				const target = await mountPage();
				setLeverage(target, '3');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('20,050.00 BOLD'), QUOTE_WAIT);
				expect(stat(target, 'Selling It Back vs Oracle Price')).toBe('4.00 % worse');
				expect(target.textContent).not.toContain('Hard to sell back right now');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'has no such figure for a lever down, which is that sale, and asks the exchange nothing more',
			async () => {
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4990n * E18, priceImpact: 0 });
				const target = await mountPage();
				setLeverage(target, '1.5');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('5,010.00 BOLD'), QUOTE_WAIT);
				expect(stat(target, 'Selling It Back vs Oracle Price')).toBeUndefined();
				expect(mockQuoteSaleBack).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The exchange quotes nothing for a small trade when the pool has nothing
	// left to pay, and the figure then read 0.00 %
	it(
		'shows no price impact where the quote has none, on the page and in the review',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 10_050n * E18, priceImpact: null });
			const target = await mountPage();
			setLeverage(target, '3');

			await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('20,050.00 BOLD'), QUOTE_WAIT);
			expect(stat(target, 'Price Impact')).toBe('—');

			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));
			adjustButton(target).click();
			await tick();
			expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
				label: 'Price impact',
				value: '—'
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// The tab showed only projected figures, and the liquidation price only
	// in the review before the wallet
	it(
		'shows leverage, collateral, debt, LTV and liquidation price before and after',
		async () => {
			// 2x to 3x: buy 5 ETH with 10,100 BOLD
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 10_100n * E18, priceImpact: 0.002 });
			const target = await mountPage();
			setLeverage(target, '3');

			await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('20,100.00 BOLD'), QUOTE_WAIT);
			expect(stat(target, 'Leverage', 'before')).toBe('2.0 x');
			expect(stat(target, 'Leverage')).toBe('3.0 x');
			expect(stat(target, 'Collateral', 'before')).toBe('10.0000 ETH');
			expect(stat(target, 'Collateral')).toBe('15.0000 ETH');
			expect(stat(target, 'Debt', 'before')).toBe('10,000.00 BOLD');
			expect(stat(target, 'LTV', 'before')).toBe('50.0 %');
			expect(stat(target, 'LTV')).toBe('67.0 %');
			// 10,000 × 1.1 / 10 and 20,100 × 1.1 / 15
			expect(stat(target, 'Liquidation Price', 'before')).toBe('$ 1,100.00');
			expect(stat(target, 'Liquidation Price')).toBe('$ 1,474.00');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The same 5.8x lever up on a trove in a batch: 119.9% is under the
	// batch's MCR + BCR (120% on ETH), and the adjustment reverts
	// ICRBelowMCRPlusBCR
	it(
		'refuses a lever up that leaves a batched trove under 120%',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({
				boldAmount: (38_000n * E18 * 101n) / 100n,
				priceImpact: 0.006
			});

			const target = await mountPage(
				makeTrove({ isInBatch: true, batchManager: '0x3333333333333333333333333333333333333333' })
			);
			setLeverage(target, '5.8');
			await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('48,380.00 BOLD'), QUOTE_WAIT);
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await tick();

			expect(target.textContent).toContain(
				'Loans in a batch need a collateral ratio of at least 120%.'
			);
			expect(adjustButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// parseEther((11.5 - 10).toFixed(18)) is 1.499999999999998224 ETH
	it(
		'sizes the flash loan exactly',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 3000n * E18, priceImpact: 0 });

			const target = await mountPage();
			setLeverage(target, '2.3');

			await vi.waitFor(() => expect(mockQuoteLeverageChange).toHaveBeenCalled(), QUOTE_WAIT);
			expect(mockQuoteLeverageChange).toHaveBeenLastCalledWith('up', 15n * 10n ** 17n, 0);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'levers down to at least the quoted BOLD, without asking about risk',
		async () => {
			// 2x to 1.5x: sell 2.5 ETH, which returns at least 4,990 BOLD
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4990n * E18, priceImpact: 0 });

			const target = await mountPage();
			setLeverage(target, '1.5');

			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false), QUOTE_WAIT);
			expect(stat(target, 'Debt')).toBe('5,010.00 BOLD');
			expect(target.textContent).not.toContain('I understand the liquidation risk');

			adjustButton(target).click();
			await tick();

			expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
				direction: 'down',
				flashLoanAmount: 25n * 10n ** 17n,
				minBoldAmount: 4990n * E18
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	describe('a lever down, judged on what its sale returns', () => {
		const checkboxes = (target: HTMLElement) => [
			...target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
		];

		// The form sent a lever down at whatever the pool paid and called it a
		// reduction of risk: on mainnet's rETH branch "Decrease to 1.5x" sold
		// rETH for 37% of its oracle value and left the loan at a higher LTV
		it(
			'refuses one whose sale would leave the loan at a higher LTV than it has',
			async () => {
				// 10 ETH against 15,000 BOLD at $2,000 is 4x, 75%. To 3x sells 2.5 ETH,
				// and a swap that returns 2,400 BOLD leaves 12,600 against $15,000: 84%
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 2400n * E18, priceImpact: 0 });

				const target = await mountPage(makeTrove({ debt: 15_000n * E18 }));
				setLeverage(target, '3');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('12,600.00 BOLD'), QUOTE_WAIT);
				expect(stat(target, 'LTV')).toBe('84.0 %');
				expect(target.textContent).toContain('This sale would not lower the LTV');
				expect(target.textContent).not.toContain('This reduces your exposure and liquidation risk');
				expect(adjustButton(target).disabled).toBe(true);
				expect(adjustButton(target).textContent).not.toContain('Decrease to');
				// Nothing to accept: it is refused whatever the user ticks
				expect(checkboxes(target)).toHaveLength(0);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says what a sale gives up from 1% of the oracle value, without asking for anything',
			async () => {
				// 2x to 1.5x sells 2.5 ETH, worth $5,000, for at least 4,925 BOLD: 1.5% less
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4925n * E18, priceImpact: 0 });

				const target = await mountPage();
				setLeverage(target, '1.5');

				await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false), QUOTE_WAIT);
				expect(stat(target, 'Swap vs Oracle Price')).toBe('1.50 % worse');
				const notice = target.textContent!.replace(/\s+/g, ' ');
				expect(notice).toContain('Sold under the oracle price');
				expect(notice).toContain(
					'This swap sells 2.5000 ETH, worth $ 5,000.00 at the oracle price, for at least 4,925.00 BOLD: 1.50 % less, counting BOLD at $1 as the protocol does. A smaller change moves the pool less.'
				);
				expect(checkboxes(target)).toHaveLength(0);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says nothing of a sale within 1% of the oracle value',
			async () => {
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4990n * E18, priceImpact: 0 });

				const target = await mountPage();
				setLeverage(target, '1.5');

				await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false), QUOTE_WAIT);
				expect(stat(target, 'Swap vs Oracle Price')).toBe('0.20 % worse');
				expect(target.textContent).not.toContain('Sold under the oracle price');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'sends one that gives up 5% or more only once the user has accepted it, and names the leverage it lands at',
			async () => {
				// 2x to 1.5x sells 2.5 ETH for at least 4,000 BOLD, 20% under $5,000:
				// 6,000 BOLD against 7.5 ETH is 40%, which is 1.67x, not 1.5x
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4000n * E18, priceImpact: 0 });

				const target = await mountPage();
				setLeverage(target, '1.5');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('6,000.00 BOLD'), QUOTE_WAIT);
				expect(stat(target, 'Leverage')).toBe('1.7 x');
				expect(stat(target, 'Swap vs Oracle Price')).toBe('20.00 % worse');
				expect(adjustButton(target).disabled).toBe(true);
				expect(adjustButton(target).textContent).toContain('Decrease to 1.7x');
				// The one thing asked is the swap: the LTV falls, so not the risk
				expect(target.textContent).toContain('I understand what this swap gives up');
				expect(target.textContent).not.toContain('I understand the liquidation risk');

				checkboxes(target)[0]!.click();
				await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));
				adjustButton(target).click();
				await tick();

				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					direction: 'down',
					flashLoanAmount: 25n * 10n ** 17n,
					minBoldAmount: 4000n * E18
				});
				expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
					label: 'Swap vs oracle price',
					value: '20.00% worse'
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		// Levering down lowers the risk the loan carries, so it isn't asked about
		// the risk it still has: nothing is asked of a loan already there
		it(
			'asks nothing about the risk a lever down leaves, when it lowers the LTV',
			async () => {
				// 10 ETH against 17,000 BOLD is 85%, at risk. To 5.9x sells 1.15 ETH for
				// at least 2,240 BOLD: 14,760 against $17,700 is 83.4%, still at risk
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 2240n * E18, priceImpact: 0 });

				const target = await mountPage(makeTrove({ debt: 17_000n * E18 }));
				setLeverage(target, '5.9');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('14,760.00 BOLD'), QUOTE_WAIT);
				expect(stat(target, 'LTV')).toBe('83.4 %');
				expect(target.textContent).not.toContain('I understand the liquidation risk');
				expect(adjustButton(target).disabled).toBe(false);
			},
			MOUNT_TEST_TIMEOUT
		);

		// BorrowerOperations refuses any adjustment that ends under MCR
		// (ICRBelowMCR), a repayment included, and the form let it reach the wallet
		it(
			'refuses one that still ends past liquidation, though it lowers the LTV',
			async () => {
				// 10 ETH against 19,000 BOLD is 95%. To 5x sells 7.5 ETH for at least
				// 14,400 BOLD: 4,600 against $5,000 is 92%, over the 90.9% limit
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 14_400n * E18, priceImpact: 0 });

				const target = await mountPage(makeTrove({ debt: 19_000n * E18 }));
				setLeverage(target, '5');

				await vi.waitFor(() => expect(stat(target, 'Debt')).toBe('4,600.00 BOLD'), QUOTE_WAIT);
				expect(stat(target, 'LTV')).toBe('92.0 %');
				expect(target.textContent).toContain('Liquidation Risk');
				expect(target.textContent).not.toContain('This sale would not lower the LTV');
				expect(adjustButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The page took the subgraph's mightBeLeveraged flag as the rule, and 23
	// of 40 recent loans without it had the zapper as receiver
	it(
		'levers a loan the zapper can act on, whether or not the subgraph flags it',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4990n * E18, priceImpact: 0 });

			const target = await mountPage(makeTrove({ mightBeLeveraged: false }));
			setLeverage(target, '1.5');

			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false), QUOTE_WAIT);
			expect(target.textContent).not.toContain('Leverage not available');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"says leverage isn't available for a loan the zapper can't act on",
		async () => {
			const target = await mountPage(makeTrove(), { leverable: false });
			setLeverage(target, '1.5');
			await new Promise((resolve) => setTimeout(resolve, 600));

			expect(target.textContent).toContain('Leverage not available for this loan');
			expect(mockQuoteLeverageChange).not.toHaveBeenCalled();
			expect(adjustButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"says when it couldn't check the loan, and retries",
		async () => {
			const retryLeverable = vi.fn();
			const target = await mountPage(makeTrove({ mightBeLeveraged: false }), {
				leverable: null,
				leverableFailed: true,
				retryLeverable
			});

			expect(target.textContent).toContain(
				"Couldn't check whether the leverage zapper can act on this loan."
			);
			expect(adjustButton(target).disabled).toBe(true);
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			expect(retryLeverable).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The slider printed its own bounds under the page's range labels: "1"
	// and "6.000000010909091"
	it(
		'labels the range once, rounded',
		async () => {
			const target = await mountPage();
			const text = target.textContent!.replace(/\s+/g, ' ');

			expect(text).toContain('6.0x (Max)');
			expect(text).not.toContain('6.0000000');
			expect(target.querySelector('.slider-range')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	// $2,000 at 110%: 3x liquidates at $1,466.67; the limit is the opening one
	it(
		'sets the target leverage from a typed liquidation price',
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 10_000n * E18, priceImpact: 0 });
			const target = await mountPage();
			const field = target.querySelector<HTMLInputElement>('.liquidation-price input')!;
			const targetValue = () => target.querySelector('.adjust-header .value')?.textContent?.trim();

			field.dispatchEvent(new FocusEvent('focus'));
			field.value = '1466.67';
			field.dispatchEvent(new Event('input', { bubbles: true }));
			await vi.waitFor(() => expect(targetValue()).toBe('3.0x'));

			field.value = '2500';
			field.dispatchEvent(new Event('input', { bubbles: true }));
			await vi.waitFor(() => expect(targetValue()).toBe('6.0x'));
		},
		MOUNT_TEST_TIMEOUT
	);

	// wstETH loans start at MCR 120%: the limit is 4.2x, and a typed liquidation
	// price of $1,600 at $2,000 is 3x (2,400 / (2,400 - 1,600))
	it(
		"takes the maximum and the typed liquidation price from the loan's own branch",
		async () => {
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 10_000n * E18, priceImpact: 0 });
			const target = await mountPage(makeTrove({ collateralIndex: 1, collateralSymbol: 'WSTETH' }));
			const field = target.querySelector<HTMLInputElement>('.liquidation-price input')!;
			const targetValue = () => target.querySelector('.adjust-header .value')?.textContent?.trim();

			expect(target.textContent).toContain('4.2x (Max)');
			field.dispatchEvent(new FocusEvent('focus'));
			field.value = '1600';
			field.dispatchEvent(new Event('input', { bubbles: true }));
			await vi.waitFor(() => expect(targetValue()).toBe('3.0x'));
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"says when the exchange can't fill the change, and can't be submitted",
		async () => {
			// The class the page sees: modules are reset for every test
			const { InsufficientLiquidityError } = await import('#lib/internals/leverage/quotes.js');
			mockQuoteLeverageChange.mockRejectedValue(new InsufficientLiquidityError());

			const target = await mountPage();
			setLeverage(target, '4');

			await vi.waitFor(
				() => expect(target.textContent).toContain('Not enough liquidity for this size'),
				QUOTE_WAIT
			);
			expect(adjustButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The tab read the wallet and the loan after awaiting its quote, so a
	// change during the quote paired one target's flash loan with another
	it(
		'never submits a quote taken for a target that has since changed',
		async () => {
			let releaseFirst: (quote: unknown) => void = () => {};
			mockQuoteLeverageChange
				.mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValueOnce({ boldAmount: 10_000n * E18, priceImpact: 0 });

			const target = await mountPage();
			setLeverage(target, '4');
			await vi.waitFor(() => expect(mockQuoteLeverageChange).toHaveBeenCalledTimes(1), QUOTE_WAIT);

			// The user settles on 3x while the 4x quote is in flight
			setLeverage(target, '3');
			await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false), QUOTE_WAIT);

			releaseFirst({ boldAmount: 20_000n * E18, priceImpact: 0 });
			await tick();

			adjustButton(target).click();
			await tick();

			expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
				direction: 'up',
				flashLoanAmount: 5n * E18,
				boldAmount: 10_000n * E18
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// "Add debt or collateral" both revert on a zombie loan
	it(
		'tells a zombie loan to borrow back to the minimum, or close',
		async () => {
			const target = await mountPage(makeTrove({ debt: 1500n * E18, isZombie: true }));
			await tick();

			expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
				'borrow enough to bring the debt back to at least 2,000 BOLD, or close the loan'
			);
			expect(target.textContent).not.toContain('Add debt or collateral');
		},
		MOUNT_TEST_TIMEOUT
	);
	// What holds a lever up back, each pinned on its own (backlog N45: the
	// gates are about to move out of the page). 10 ETH against 10,000 BOLD at
	// $2,000, levered to 3x: 15 ETH ($30,000) against 10,000 BOLD plus the quote.
	describe('what holds a lever up back', () => {
		const BATCH_ALERT = 'Not enough collateral for a batch';
		const batched = () =>
			makeTrove({ isInBatch: true, batchManager: '0x3333333333333333333333333333333333333333' });
		const levered = async (trove: Loan, bold: bigint) => {
			mockQuoteLeverageChange.mockResolvedValue({ boldAmount: bold * E18, priceImpact: 0 });
			const target = await mountPage(trove);
			setLeverage(target, '3');
			await vi.waitFor(
				() =>
					expect(stat(target, 'Debt')).toBe(`${(10_000n + bold).toLocaleString('en-US')}.00 BOLD`),
				QUOTE_WAIT
			);
			return target;
		};

		// 15,500 BOLD for 5 ETH is 55% over their $10,000, so the swap is
		// accepted too: each of the two is asked, and neither stands for the other
		it(
			'can be opened by acknowledging an at-risk result and accepting what the swap gives up',
			async () => {
				// 85%: over the 83.3% line, under the 90.9% one
				const target = await levered(makeTrove(), 15_500n);
				expect(target.textContent).toContain('Bought over the oracle price');
				const [swap, risk] = [
					...target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
				];

				swap!.click();
				await tick();
				expect(adjustButton(target).disabled).toBe(true);
				swap!.click();
				risk!.click();
				await tick();
				expect(adjustButton(target).disabled).toBe(true);

				swap!.click();
				await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);

		// 28,000 BOLD against $30,000: 107%, under the 110% minimum
		it(
			'refuses a lever up that ends liquidatable, with no acknowledgment to give',
			async () => {
				const target = await levered(makeTrove(), 18_000n);

				expect(target.querySelector('input[type="checkbox"]')).toBeNull();
				await tick();
				expect(adjustButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// 25,500 BOLD against $30,000: 117.6%, over MCR but under a batch's 120%
		it(
			'refuses a batched lever up under MCR + BCR, acknowledged or not',
			async () => {
				const target = await levered(batched(), 15_500n);

				expect(target.textContent).toContain(BATCH_ALERT);
				target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
				await tick();
				expect(adjustButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		// wstETH loans start at MCR 120%, so a batch's minimum there is 130%
		it(
			'holds a batched lever up to the minimum of its own branch',
			async () => {
				// $30,000 against 24,000 BOLD: 125%, over 120% and under 130%
				const target = await levered(
					makeTrove({
						collateralIndex: 1,
						collateralSymbol: 'WSTETH',
						isInBatch: true,
						batchManager: '0x3333333333333333333333333333333333333333'
					}),
					14_000n
				);

				expect(target.textContent).toContain(BATCH_ALERT);
				expect(target.textContent).toContain('at least 130%');
				// The quote is for that branch's pool
				expect(mockQuoteLeverageChange).toHaveBeenCalledWith('up', 5n * E18, 1);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'leaves the batch minimum to a loan that is in a batch',
			async () => {
				const target = await levered(makeTrove(), 15_500n);

				expect(target.textContent).not.toContain(BATCH_ALERT);
			},
			MOUNT_TEST_TIMEOUT
		);

		// Past liquidation it is the risk that is said, not the batch
		it(
			'does not blame the batch for a lever up that ends liquidatable',
			async () => {
				const target = await levered(batched(), 18_000n);

				expect(target.textContent).not.toContain(BATCH_ALERT);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'does not judge the batch minimum without a price',
			async () => {
				livePrice = null;
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 15_500n * E18, priceImpact: 0 });
				const target = await mountPage(batched());
				setLeverage(target, '3');
				await vi.waitFor(() => expect(mockQuoteLeverageChange).toHaveBeenCalled(), QUOTE_WAIT);
				await tick();

				expect(target.textContent).not.toContain(BATCH_ALERT);
			},
			MOUNT_TEST_TIMEOUT
		);

		// 10 ETH against 17,400 BOLD is 114.9%, under a batch's 120%: the loan
		// is already there, and a slider left where it started changes nothing
		it(
			'says nothing of the batch minimum while the target is the current leverage',
			async () => {
				const target = await mountPage(
					makeTrove({
						isInBatch: true,
						batchManager: '0x3333333333333333333333333333333333333333',
						debt: 17_400n * E18
					})
				);
				await tick();

				expect(target.textContent).not.toContain(BATCH_ALERT);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	describe('the swap quote', () => {
		// A slider that has not moved asks the exchange for nothing. At 10,300
		// BOLD the position is 2.06x and the slider rests at 2.1x: a flash loan
		// of 0.185 ETH, but a change too small to make.
		it(
			'is not taken for a target that is the current leverage',
			async () => {
				await mountPage(makeTrove({ debt: 10_300n * E18 }));
				await new Promise((resolve) => setTimeout(resolve, 600));

				expect(mockQuoteLeverageChange).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		// Without the oracle's own price there is no flash loan to size
		it(
			'is not taken when the flash loan cannot be sized',
			async () => {
				rawPrice = null;
				const target = await mountPage();
				setLeverage(target, '3');
				await new Promise((resolve) => setTimeout(resolve, 600));

				expect(mockQuoteLeverageChange).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not taken for a loan the zapper cannot lever',
			async () => {
				const target = await mountPage(makeTrove(), { leverable: false });
				setLeverage(target, '3');
				await new Promise((resolve) => setTimeout(resolve, 600));

				expect(mockQuoteLeverageChange).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says when the swap cannot be quoted, and stays closed',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				mockQuoteLeverageChange.mockRejectedValue(new Error('rpc down'));
				const target = await mountPage();
				setLeverage(target, '3');

				await vi.waitFor(
					() => expect(target.textContent).toContain("The swap couldn't be quoted"),
					QUOTE_WAIT
				);
				expect(adjustButton(target).disabled).toBe(true);
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// In Safety Mode, a lever up borrows, which BorrowerOperations refuses
	// unless it brings the branch back to CCR; a lever down sells collateral,
	// and is refused unless the sale returns its oracle value (:1409). Both
	// went to the simulation.
	describe('below the critical collateral ratio', () => {
		// 1,000 ETH at $2,000 against 1.4M BOLD: 142.8%, under 150%
		const belowCcr: BranchTotals = {
			totalColl: 1000n * E18,
			totalDebt: 1_400_000n * E18,
			price: 2000n * E18,
			ccr: 15n * 10n ** 17n
		};

		it(
			'refuses a lever up, and allows it when the branch is above CCR',
			async () => {
				// 2x to 2.5x: buy 2.5 ETH with 5,025 BOLD
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 5025n * E18, priceImpact: 0 });
				branchTotals = belowCcr;
				const target = await mountPage();
				setLeverage(target, '2.5');

				await vi.waitFor(
					() => expect(target.textContent).toContain('Borrowing more is allowed only'),
					QUOTE_WAIT
				);
				expect(adjustButton(target).disabled).toBe(true);

				cleanup?.();
				branchTotals = { ...belowCcr, totalDebt: 1_200_000n * E18 };
				const above = await mountPage();
				setLeverage(above, '2.5');
				await vi.waitFor(() => expect(adjustButton(above).disabled).toBe(false), QUOTE_WAIT);
				expect(above.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);

		// 2.5 ETH more for 5,025 BOLD leaves $2,005,000 against 1,336,525 BOLD:
		// 150.02%, and 149.96% with a 500 BOLD fee
		it(
			'counts the upfront fee when it checks what a lever up leaves the branch at',
			async () => {
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 5025n * E18, priceImpact: 0 });
				branchTotals = { ...belowCcr, totalDebt: 1_331_500n * E18 };
				const free = await mountPage();
				setLeverage(free, '2.5');
				await vi.waitFor(() => expect(adjustButton(free).disabled).toBe(false), QUOTE_WAIT);
				cleanup?.();

				const fees = await import('#lib/internals/troves/fees.js');
				vi.mocked(fees.predictAdjustTroveUpfrontFee).mockResolvedValue(500n * E18);
				const charged = await mountPage();
				setLeverage(charged, '2.5');
				await vi.waitFor(
					() => expect(charged.textContent).toContain('Branch collateral ratio too low'),
					QUOTE_WAIT
				);
				expect(adjustButton(charged).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			"refuses a lever down whose swap returns less than the collateral's oracle value",
			async () => {
				// 2x to 1.5x: sell 2.5 ETH, $5,000 at the oracle, for at least 4,990 BOLD
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 4990n * E18, priceImpact: 0 });
				branchTotals = belowCcr;
				const target = await mountPage();
				setLeverage(target, '1.5');

				await vi.waitFor(
					() => expect(target.textContent).toContain('Branch collateral ratio too low'),
					QUOTE_WAIT
				);
				expect(target.textContent).toContain(
					'oracle value, 5,000.00 BOLD here, and this swap is quoted at 4,990.00 BOLD'
				);
				expect(adjustButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'allows a lever down whose swap returns the oracle value',
			async () => {
				mockQuoteLeverageChange.mockResolvedValue({ boldAmount: 5000n * E18, priceImpact: 0 });
				branchTotals = belowCcr;
				const target = await mountPage();
				setLeverage(target, '1.5');

				await vi.waitFor(() => expect(adjustButton(target).disabled).toBe(false), QUOTE_WAIT);
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
