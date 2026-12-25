import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { CollateralSymbol, Loan } from '#lib/types/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { headMovingOn } from 'web3state-svelte/testing/stand-ins';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';
import type { LoanView } from '#lib/state/loans/loanView.js';
import type { StateMock } from '../../mocks/stateMock.js';

/**
 * The Close Loan tab. Repaying from the wallet burns the entire debt as of
 * the block the close lands in, so the wallet has to hold it.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

function makeTrove(overrides: Partial<Loan> = {}): Loan {
	return {
		id: '1:123',
		troveId: '123',
		collateralIndex: 1,
		collateralSymbol: 'WSTETH',
		status: 'active',
		deposit: 10n * WAD,
		debt: 10_000n * WAD,
		interestRate: 55_000000000000000n,
		interestRatePercent: 5.5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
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
		branchId: 1,
		collateralSymbol: 'WSTETH',
		collateralAmount: Number(trove.deposit) / 1e18,
		debtAmount: Number(trove.debt) / 1e18,
		interestRate: trove.interestRatePercent,
		batchManager: trove.batchManager,
		ltv: 50,
		liquidationPrice: 1100,
		riskLevel: 'low'
	};
}

// The live debt: 10,000 BOLD recorded plus 20 of interest
const latestTroveData = {
	entireDebt: 10_020n * WAD,
	entireColl: 10n * WAD,
	redistBoldDebtGain: 0n,
	redistCollGain: 0n,
	accruedInterest: 20n * WAD,
	recordedDebt: 10_000n * WAD,
	annualInterestRate: 55_000000000000000n,
	weightedRecordedDebt: 0n,
	accruedBatchManagementFee: 0n,
	lastInterestRateAdjTime: 0n
};

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockGetLatestTroveData: ReturnType<typeof vi.fn>;
let mockQuoteExactOutput: ReturnType<typeof vi.fn>;
let boldBalance: bigint;
// The branch's totals in the safety-mode state object (null = never read), and
// whether it is shut down
let branchTotals: BranchTotals | null;
let isShutdown: boolean;
// Whether the oracle of the loan's collateral has failed, for good
let oracleFailed: boolean;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage(trove = makeTrove(), context: Record<string, unknown> = {}) {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/loan/close/+page.svelte')).default;
	const LoanContextHost = (await import('../../mocks/LoanContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(LoanContextHost, {
		target,
		props: {
			Page,
			flowContext: standInFlowContext(mockStartFlow),
			context: { trove, loan: makeLoan(trove), mode: 'borrow', leverable: true, ...context }
		}
	});

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function closeButton(target: HTMLElement) {
	return [...target.querySelectorAll('button')].find((el) =>
		el.textContent?.includes('Close Loan & Withdraw Collateral')
	) as HTMLButtonElement;
}

// The second checkbox; the first picks the repay method
async function confirm(target: HTMLElement) {
	target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click();
	await tick();
}

describe('close loan tab', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		boldBalance = 50_000n * WAD;
		branchTotals = null;
		isShutdown = false;
		oracleFailed = false;
		mockGetLatestTroveData = vi.fn().mockResolvedValue(latestTroveData);
		mockQuoteExactOutput = vi.fn().mockResolvedValue(5n * WAD);

		// Nothing here reads the chain but the block clock, which asks for the
		// head once a block time and beats for a new block
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>())
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			getBlock: headMovingOn()
		}));
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: ACCOUNT,
						isConnected: true,
						chainId: 1,
						connect: vi.fn(),
						onContextChange: () => () => {},
						get boldBalance() {
							return boldBalance;
						},
						freshBoldBalance: async () => boldBalance
					},
					prices: {
						getPrice: () => 2000,
						getRawPrice: () => 2000n * WAD,
						isStale: (symbol: CollateralSymbol) => symbol === 'WSTETH' && oracleFailed,
						oracleFailed: (symbol: CollateralSymbol) => symbol === 'WSTETH' && oracleFailed
					},
					troves: { refreshLive: vi.fn() },
					// The loan is on branch 1: another branch's totals say nothing about it
					safetyMode: {
						getBranchTotals: (branchId: number) => (branchId === 1 ? branchTotals : null)
					},
					shutdown: { isBranchShutdown: () => isShutdown }
				}) satisfies StateMock
		);

		vi.doMock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
			getLatestTroveData: mockGetLatestTroveData
		}));

		// The repay-from-collateral path quotes the swap
		vi.doMock('#lib/internals/leverage/quotes.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/leverage/quotes.js')>()),
			quoteExactOutput: mockQuoteExactOutput
		}));
		// and flash-loans the collateral it sells, which Balancer can lend here
		vi.doMock('#lib/internals/leverage/flashLoans.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/leverage/flashLoans.js')>()),
			assertFlashLoanable: vi.fn(async () => {})
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// Closing burns the entire debt plus whatever interest accrues before it
	// lands. The page never read the balance, and the close reverted (on the
	// ETH branch, after its approval had mined).
	it(
		'asks the wallet for the debt plus 0.1% before closing with BOLD',
		async () => {
			// 10,020 owed; 10,030.02 needed with the buffer
			boldBalance = 10_030n * WAD;
			const target = await mountPage();
			await confirm(target);

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			expect(target.textContent).toContain('10,030.02 BOLD');
			expect(closeButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Short by less than a cent, it named the same figure twice
	it(
		'names the BOLD needed rounded up and the BOLD held rounded down',
		async () => {
			// 10,030.024004 needed
			mockGetLatestTroveData.mockResolvedValue({
				...latestTroveData,
				entireDebt: 10_020_004n * 10n ** 15n
			});
			boldBalance = 10_030_019n * 10n ** 15n;
			const target = await mountPage();

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
				'0.1% more than the debt: 10,030.03 BOLD. Your wallet holds 10,030.01 BOLD.'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The close tab is the only one a shut-down branch leaves open, and its
	// loans owe no more interest: a wallet that held the debt was turned away
	it(
		'asks for the debt and no more once the branch has shut down',
		async () => {
			isShutdown = true;
			boldBalance = 10_020n * WAD;
			const target = await mountPage();
			await confirm(target);
			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
			expect(target.textContent).not.toContain('Insufficient BOLD balance');

			cleanup?.();
			boldBalance = 10_019n * WAD;
			const short = await mountPage();
			await vi.waitFor(() => expect(short.textContent).toContain('Insufficient BOLD balance'));
			const alert = short.textContent!.replace(/\s+/g, ' ');
			expect(alert).toContain('Closing repays the whole debt: 10,020.00 BOLD. Your wallet holds');
			expect(alert).not.toContain('0.1%');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'closes once the wallet holds the debt and the buffer',
		async () => {
			boldBalance = 10_031n * WAD;
			const target = await mountPage();
			await confirm(target);

			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
			expect(target.textContent).not.toContain('Insufficient BOLD balance');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'needs no BOLD to repay from collateral',
		async () => {
			boldBalance = 0n;
			const target = await mountPage(makeTrove(), { mode: 'multiply' });
			await confirm(target);
			await tick();

			expect(target.textContent).not.toContain('Insufficient BOLD balance');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The default followed the subgraph's mightBeLeveraged flag, whatever the
	// loan was shown as
	it(
		'repays from collateral by default for a multiply position, from the wallet for a loan',
		async () => {
			const repayToggle = (target: HTMLElement) =>
				target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!;

			const multiply = await mountPage(makeTrove(), { mode: 'multiply' });
			expect(repayToggle(multiply).checked).toBe(true);
			cleanup?.();

			const flaggedLoan = await mountPage(makeTrove({ mightBeLeveraged: true }), {
				mode: 'borrow'
			});
			expect(repayToggle(flaggedLoan).checked).toBe(false);
			cleanup?.();
		},
		MOUNT_TEST_TIMEOUT
	);

	// Only a loan the leverage zapper receives can be closed from its
	// collateral. The page offered it for every loan, quoted it and enabled the
	// button; the recipe then refused in words about leverage changes
	describe('a loan the zapper cannot close from its collateral', () => {
		const fromCollateralBox = (target: HTMLElement) =>
			[...target.querySelectorAll('label')].find((el) =>
				el.textContent?.includes('Repay from collateral')
			);

		it(
			'is offered no close from collateral, and told why',
			async () => {
				const target = await mountPage(makeTrove(), { mode: 'multiply', leverable: false });
				await tick();

				expect(fromCollateralBox(target)).toBeUndefined();
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					"The full debt is repaid from the BOLD in your wallet. This loan can't be closed from its collateral: that goes through the app's leverage zapper, which can only act on loans a zapper opened, and this one was opened another way."
				);
				expect(mockQuoteExactOutput).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not pointed to it when the wallet is short of BOLD',
			async () => {
				boldBalance = 0n;
				const target = await mountPage(makeTrove(), { leverable: false });

				await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
				expect(target.textContent).not.toContain('Or repay from collateral instead');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is pointed to it when the zapper can',
			async () => {
				boldBalance = 0n;
				const target = await mountPage();

				await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
				expect(target.textContent).toContain('Or repay from collateral instead');
				expect(fromCollateralBox(target)).toBeDefined();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not offered it while the check is unknown, and a failed check says so with a Retry',
			async () => {
				const retryLeverable = vi.fn();
				const target = await mountPage(makeTrove(), {
					mode: 'multiply',
					leverable: null,
					leverableFailed: true,
					retryLeverable
				});
				await tick();

				expect(fromCollateralBox(target)).toBeUndefined();
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					"Couldn't check whether this loan can be closed from its collateral."
				);
				// Unknown is not a no: the page gives no reason the check didn't
				expect(target.textContent).not.toContain('this one was opened another way');
				[...target.querySelectorAll('button')]
					.find((el) => el.textContent?.trim() === 'Retry')!
					.click();
				expect(retryLeverable).toHaveBeenCalledTimes(1);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// With repay-from-collateral the figure is what's left after the swap, which
	// only a quote says. It showed the whole deposit while the quote loaded,
	// failed, or found the position can't be closed this way.
	describe('collateral to receive when repaying from collateral', () => {
		const received = (target: HTMLElement) =>
			[...target.querySelectorAll('.summary-item')]
				.find(
					(el) =>
						el.querySelector('.summary-label')?.textContent?.trim() === 'Collateral to Receive'
				)
				?.querySelector('.token-amount .main')
				?.textContent?.replace(/\s+/g, ' ')
				.trim();

		it(
			'shows — while the swap is being quoted',
			async () => {
				mockQuoteExactOutput.mockReturnValue(new Promise(() => {}));
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await vi.waitFor(() => expect(mockQuoteExactOutput).toHaveBeenCalled());

				expect(received(target)).toContain('—');
				expect(received(target)).not.toContain('10');
				expect(target.textContent).not.toContain('~$20,000');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'shows — when the quote failed',
			async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				mockQuoteExactOutput.mockRejectedValue(new Error('pool down'));
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await vi.waitFor(() => expect(target.textContent).toContain('Quote Unavailable'));

				expect(received(target)).toContain('—');
			},
			MOUNT_TEST_TIMEOUT
		);

		// A thin pool asks that of a healthy loan too (979 ETH against 894,643
		// BOLD was quoted 1,224 ETH): the page said the debt was worth more than
		// the collateral, which the pool's price doesn't say
		it(
			'shows — when the exchange asks more collateral for the debt than the loan holds, and says that',
			async () => {
				mockQuoteExactOutput.mockResolvedValue(10n * WAD);
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Cannot Close From Collateral')
				);

				expect(received(target)).toContain('—');
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					"At the exchange's price now, repaying the debt would take more WSTETH than this loan holds"
				);
				expect(target.textContent).not.toContain('worth more than the collateral');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The exchange can't fill the swap: the page said the quote was
		// unavailable "until the quote is available", for a pool that stays dry
		it(
			'says there is not enough liquidity when the exchange can’t fill the swap, and what to do',
			async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				const { InsufficientLiquidityError } = await import('#lib/internals/leverage/quotes.js');
				mockQuoteExactOutput.mockRejectedValue(new InsufficientLiquidityError());
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await vi.waitFor(() => expect(target.textContent).toContain('Not enough liquidity'));

				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					"The exchange can't fill the swap that would repay this debt from the collateral. Repay with BOLD from your wallet instead (uncheck the option above)."
				);
				expect(target.textContent).not.toContain('Quote Unavailable');
				expect(received(target)).toContain('—');
				await confirm(target);
				expect(closeButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'shows what the quote leaves, and the whole deposit when repaying with BOLD',
			async () => {
				// The quote sells 5 of the 10 WSTETH
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await vi.waitFor(() => expect(received(target)).toContain('5.0000'));
				cleanup?.();

				const withBold = await mountPage(makeTrove(), { mode: 'borrow' });
				expect(received(withBold)).toContain('10.0000');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The page showed the entire debt as "Principal" and added the interest
	// on top, so the rows came to more than the total
	it(
		'breaks the debt down into parts that add up to the total',
		async () => {
			// A batched loan: 10,000 recorded + 20 interest + 5 management fee
			// + 3 redistributed = 10,028
			mockGetLatestTroveData.mockResolvedValue({
				...latestTroveData,
				entireDebt: 10_028n * WAD,
				accruedBatchManagementFee: 5n * WAD,
				redistBoldDebtGain: 3n * WAD
			});
			// The loan state object overlays the live entire debt onto the trove
			const target = await mountPage(makeTrove({ debt: 10_028n * WAD, isInBatch: true }));

			const rows = () =>
				[...target.querySelectorAll('.breakdown-item')].map((row) =>
					[...row.querySelectorAll('span')].map((span) =>
						span.textContent?.replace(/\s+/g, ' ').trim()
					)
				);
			await vi.waitFor(() => expect(rows()).toHaveLength(5));
			expect(rows().map(([label, value]) => [label, value?.split(' ')[0]])).toEqual([
				['Recorded Debt', '10,000.00'],
				['Accrued Interest', '20.00'],
				['Batch Management Fee', '5.00'],
				['Redistributed Debt', '3.00'],
				['Total', '10,028.00']
			]);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The rows went through floats: interest under a cent read 0.00, and
	// nothing showed the exact amount the close burns
	it(
		'shows interest under a cent as <0.01, and the exact total on hover',
		async () => {
			mockGetLatestTroveData.mockResolvedValue({
				...latestTroveData,
				entireDebt: 10_000n * WAD + 4_000_000_000_000_001n,
				accruedInterest: 4_000_000_000_000_001n
			});
			const target = await mountPage();

			const row = (label: string) =>
				[...target.querySelectorAll('.breakdown-item')].find((el) =>
					el.textContent?.includes(label)
				);
			await vi.waitFor(() => expect(row('Accrued Interest')).toBeTruthy());
			expect(row('Accrued Interest')!.textContent!.replace(/\s+/g, '')).toContain('<0.01BOLD');
			expect(row('Total')!.querySelector<HTMLElement>('.amount')!.title).toBe(
				'10,000.004000000000000001 BOLD'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	// BorrowerOperations returns the gas deposit as WETH on an LST branch,
	// and the summary didn't say so; the collateral-repay zapper unwraps it
	it(
		'says the gas deposit comes back as WETH, or as ETH from collateral',
		async () => {
			const target = await mountPage();
			await tick();
			expect(target.textContent).toContain('plus the 0.0375 ETH gas deposit, returned as WETH');

			target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.click();
			await tick();
			expect(target.textContent).toContain('plus the 0.0375 ETH gas deposit, returned as ETH');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The page showed error.message as is: the ownership guard's internal
	// wording, or a viem error's full text with the RPC URL in it
	it(
		'explains a close that could not start instead of showing the raw error',
		async () => {
			const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/internals/troves/troveData.js');
			mockStartFlow.mockRejectedValue(new Error(TROVE_NOT_OWNED_MESSAGE));
			const target = await mountPage();
			await confirm(target);
			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

			closeButton(target).click();

			await vi.waitFor(() =>
				expect(target.textContent).toContain('This loan belongs to a different account')
			);
			expect(target.textContent).not.toContain(TROVE_NOT_OWNED_MESSAGE);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says why the close could not be prepared, and goes again',
		async () => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			mockStartFlow.mockRejectedValueOnce(new Error('allowance read failed'));
			const target = await mountPage();
			await confirm(target);
			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

			closeButton(target).click();
			await vi.waitFor(() =>
				expect(target.textContent).toContain(
					'Could not prepare the transaction: allowance read failed'
				)
			);
			expect(closeButton(target).disabled).toBe(false);

			closeButton(target).click();
			await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(2));
			await vi.waitFor(() => expect(target.textContent).not.toContain('Could not prepare'));
			logged.mockRestore();
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'disables the button and says Processing while the flow starts',
		async () => {
			let release!: (started: boolean) => void;
			mockStartFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
			const target = await mountPage();
			await confirm(target);
			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

			closeButton(target).click();
			const processing = () =>
				[...target.querySelectorAll('button')].find(
					(b) => b.textContent?.trim() === 'Processing...'
				);
			await vi.waitFor(() => expect(processing()?.disabled).toBe(true));

			release(true);
			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	// A close can't be undone: the review before the wallet says what leaves
	// and what comes back
	describe('the review before the wallet', () => {
		it(
			'says the debt repaid from the wallet and the collateral and gas deposit returned',
			async () => {
				const target = await mountPage();
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
				closeButton(target).click();
				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));

				expect(mockStartFlow.mock.calls[0]![1].review).toEqual([
					{ label: 'Debt repaid', value: '10,020.00 BOLD, from your wallet' },
					{ label: 'Collateral returned', value: '10.0000 WSTETH' },
					{ label: 'Gas deposit returned', value: '0.0375 ETH, returned as WETH' }
				]);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says what is sold to repay the debt, and the least that comes back',
			async () => {
				// The quote sells 5 of the 10 WSTETH
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
				closeButton(target).click();
				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));

				expect(mockStartFlow.mock.calls[0]![1].review).toEqual([
					{ label: 'Debt repaid', value: '10,020.00 BOLD' },
					{ label: 'Collateral sold to repay it', value: '5.0000 WSTETH' },
					// 5 WSTETH are worth $10,000, and buy the 10,020 BOLD plus 0.05%
					{ label: 'Swap vs oracle price', value: '0.25% better' },
					{ label: 'Collateral returned (at least)', value: '5.0000 WSTETH' },
					{ label: 'Gas deposit returned', value: '0.0375 ETH, returned as ETH' }
				]);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The zapper sells at whatever the pool quotes, and the page showed neither
	// what the sale was worth nor what it gave up
	describe('a close from collateral, judged on what its sale gives up', () => {
		const breakdown = (target: HTMLElement, label: string) =>
			[...target.querySelectorAll('.breakdown-item')]
				.find((el) => el.firstElementChild?.textContent?.trim() === label)
				?.lastElementChild?.textContent?.replace(/\s+/g, ' ')
				.trim();
		const checkbox = (target: HTMLElement, label: RegExp) =>
			[...target.querySelectorAll('label')]
				.find((el) => label.test(el.textContent ?? ''))!
				.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

		it(
			'shows what is sold, what that is worth at the oracle price, and how the sale stands against it',
			async () => {
				// 5 of the 10 WSTETH, worth $10,000, buy the 10,020 BOLD plus 0.05%
				const target = await mountPage(makeTrove(), { mode: 'multiply' });

				await vi.waitFor(() => expect(breakdown(target, 'Collateral Sold')).toBe('5.0000 WSTETH'));
				expect(target.textContent).not.toContain('Price Unavailable');
				expect(breakdown(target, 'Its Value at the Oracle Price')).toBe('$ 10,000.00');
				expect(breakdown(target, 'Swap vs Oracle Price')).toBe('0.25 % better');
				expect(target.textContent).not.toContain('Sold under the oracle price');
			},
			MOUNT_TEST_TIMEOUT
		);

		// Nothing else stands between a close from collateral and the pool's price
		it(
			'does not close from collateral while there is no price to judge the sale by, and says so',
			async () => {
				const { prices } = await import('#lib/state/index.js');
				prices.getRawPrice = () => undefined;
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await confirm(target);

				await vi.waitFor(() => expect(target.textContent).toContain('Price Unavailable'));
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					"so the sale that repays the debt can't be checked against it"
				);
				expect(closeButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'shows none of it for a close paid from the wallet',
			async () => {
				const target = await mountPage();
				await tick();

				expect(target.textContent).not.toContain('Sale That Repays It');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'closes at a sale that gives up 5% or more only once the user has accepted it',
			async () => {
				// 6 WSTETH, worth $12,000, for the same 10,025.01 BOLD: 16.46% under
				mockQuoteExactOutput.mockResolvedValue(6n * WAD);
				const target = await mountPage(makeTrove(), { mode: 'multiply' });

				await vi.waitFor(() =>
					expect(breakdown(target, 'Swap vs Oracle Price')).toBe('16.46 % worse')
				);
				const notice = target.textContent!.replace(/\s+/g, ' ');
				expect(notice).toContain('Sold under the oracle price');
				expect(notice).toContain(
					'This swap sells 6.0000 WSTETH, worth $ 12,000.00 at the oracle price, for at least 10,025.01 BOLD: 16.46 % less, counting BOLD at $1 as the protocol does. Repaying with BOLD from your wallet avoids the swap (uncheck the option above).'
				);

				checkbox(target, /this will close my loan/).click();
				await tick();
				expect(closeButton(target).disabled).toBe(true);

				checkbox(target, /what this swap gives up/).click();
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
				closeButton(target).click();
				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));
				expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
					label: 'Swap vs oracle price',
					value: '16.46% worse'
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		// $2,000 is then the last price the protocol recorded, and the market may
		// be anywhere: nothing on the page is a comparison with it
		it(
			'gives the price of the sale to compare with the market once the oracle has failed',
			async () => {
				isShutdown = true;
				oracleFailed = true;
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await confirm(target);

				await vi.waitFor(() => expect(breakdown(target, 'Collateral Sold')).toBe('5.0000 WSTETH'));
				const page = target.textContent!.replace(/\s+/g, ' ');
				expect(page).toContain(
					'The WSTETH oracle has failed, so there is no current price to check this sale against. It sells 5.0000 WSTETH for at least 10,025.01 BOLD: 2,005.00 BOLD for each.'
				);
				expect(page).not.toContain('Oracle Price');
				expect(target.querySelector('.close-summary .stale-price')?.textContent?.trim()).toBe(
					'last recorded'
				);
				expect(closeButton(target).disabled).toBe(true);

				checkbox(target, /compared this sale with the market/).click();
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'stops a close whose sale got worse between the page’s quote and the click, and says so',
			async () => {
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

				mockQuoteExactOutput.mockResolvedValue(6n * WAD);
				closeButton(target).click();

				await vi.waitFor(() =>
					expect(target.textContent).toContain(
						'The exchange now takes more collateral for the debt than the page showed.'
					)
				);
				expect(mockStartFlow).not.toHaveBeenCalled();
				// The page shows the quote that was refused, and asks for it
				expect(breakdown(target, 'Swap vs Oracle Price')).toBe('16.46 % worse');
				expect(target.textContent).toContain('I understand what this swap gives up');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The submit re-quotes; a price move since the preview can leave the
	// collateral short of the debt
	it(
		'refuses a collateral close whose submit-time quote needs all the collateral',
		async () => {
			const target = await mountPage();
			target.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.click();
			await confirm(target);
			await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

			mockQuoteExactOutput.mockResolvedValue(10n * WAD);
			closeButton(target).click();

			await vi.waitFor(() =>
				expect(target.textContent).toContain(
					'This loan cannot be closed from its collateral: at the exchange’s price now, repaying the debt would take more collateral than the loan holds. Repay with BOLD from your wallet instead.'
				)
			);
			expect(target.textContent).not.toContain('Could not prepare');
			expect(mockStartFlow).not.toHaveBeenCalled();
		},
		MOUNT_TEST_TIMEOUT
	);
	// The page read the trove once, when it opened. Days of interest, or a
	// redemption, since then moved the debt and the collateral the request used
	describe('what the close is built from', () => {
		const CHANGED = { ...latestTroveData, entireDebt: 10_080n * WAD, entireColl: 9n * WAD };

		it(
			'reads the trove again at submit and sizes the collateral close from it',
			async () => {
				const { applySlippage } = await import('#lib/internals/protocol/rules.js');
				const target = await mountPage(makeTrove(), { mode: 'multiply' });
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

				mockGetLatestTroveData.mockResolvedValue(CHANGED);
				closeButton(target).click();
				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));

				// The swap is quoted for the debt now, and the floor is what remains of
				// the collateral now (the mocked quote sells 5 of it)
				expect(mockQuoteExactOutput).toHaveBeenLastCalledWith(
					applySlippage(10_080n * WAD, 0.0005, true),
					true,
					1
				);
				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'closeLeverage',
					flashLoanAmount: 5n * WAD,
					// What its step asks the exchange about once more
					boldAmount: applySlippage(10_080n * WAD, 0.0005, true),
					minCollateralAmount: 4n * WAD
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'checks the wallet against the debt now, not the debt the page opened with',
			async () => {
				// Enough for 10,020 and its buffer, short of 10,080 and its buffer
				boldBalance = 10_040n * WAD;
				const target = await mountPage();
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

				mockGetLatestTroveData.mockResolvedValue(CHANGED);
				closeButton(target).click();

				await vi.waitFor(() =>
					expect(target.textContent).toContain('no longer holds enough BOLD to close this loan')
				);
				expect(mockStartFlow).not.toHaveBeenCalled();
				// And the gate above follows: the figures were read again
				await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'checks the wallet balance again at submit, not only when the page opened',
			async () => {
				const target = await mountPage();
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

				// Spent since the page read it
				boldBalance = 100n * WAD;
				closeButton(target).click();

				await vi.waitFor(() =>
					expect(target.textContent).toContain('no longer holds enough BOLD to close this loan')
				);
				expect(mockStartFlow).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'closes with BOLD once the fresh reads still cover it',
			async () => {
				const target = await mountPage();
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));

				closeButton(target).click();

				await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(1));
				expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
					recipeId: 'closeTrove',
					branchId: 1,
					troveId: '123'
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			// Interest adds to the debt every block; it was read every 30 s
			'keeps the figures on screen current while the page is open, once a block',
			async () => {
				// Only the interval is faked: the page registers it when it mounts
				vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
				try {
					await mountPage();
					await tick();
					await tick();
					const reads = mockGetLatestTroveData.mock.calls.length;
					expect(reads).toBe(1);

					vi.advanceTimersByTime(BLOCK_TIME_MS - 1);
					await tick();
					expect(mockGetLatestTroveData.mock.calls.length).toBe(reads);

					vi.advanceTimersByTime(1);
					await tick();

					expect(mockGetLatestTroveData.mock.calls.length).toBe(reads + 1);
				} finally {
					cleanup?.();
					vi.useRealTimers();
				}
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// closeTrove requires the branch to stay at CCR or above once the loan
	// leaves it, unless the branch is shut down (:722). Upstream lets it
	// revert; Heavy refuses it with the reason (P5).
	describe('below the critical collateral ratio', () => {
		// 1,000 ETH at $2,000 against 1.4M BOLD: 142.8%, under 150%. The loan,
		// at 199.6%, is above it, so closing lowers the branch further.
		const belowCcr: BranchTotals = {
			totalColl: 1000n * WAD,
			totalDebt: 1_400_000n * WAD,
			price: 2000n * WAD,
			ccr: 15n * 10n ** 17n
		};

		it(
			'refuses to close, and says what is still possible',
			async () => {
				branchTotals = belowCcr;
				const target = await mountPage();
				await vi.waitFor(() =>
					expect(target.textContent).toContain('Branch collateral ratio too low')
				);
				expect(target.textContent).toContain(
					'A loan can be closed only if the branch stays at 150% or more, and closing this one would leave it at 142.4%.'
				);
				await confirm(target);
				expect(closeButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'closes on a shut-down branch, which skips the check',
			async () => {
				branchTotals = belowCcr;
				isShutdown = true;
				const target = await mountPage();
				await vi.waitFor(() => expect(mockGetLatestTroveData).toHaveBeenCalled());
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'closes when the branch is above CCR',
			async () => {
				branchTotals = { ...belowCcr, totalDebt: 1_200_000n * WAD };
				const target = await mountPage();
				await vi.waitFor(() => expect(mockGetLatestTroveData).toHaveBeenCalled());
				await confirm(target);
				await vi.waitFor(() => expect(closeButton(target).disabled).toBe(false));
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
