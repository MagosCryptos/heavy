import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { flushSync } from 'svelte';
import type { Delegate } from '#lib/types/index.js';
import type { BranchTotals } from '#lib/internals/protocol/rules.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The multiply form quotes the swap as the user types and previews the
 * position from that quote: the trove borrows exactly the quoted BOLD, which
 * the oracle value of the flash loan only approximates. Submit sends the
 * quote on screen, and only while it still matches the form.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const DELEGATE_ADDRESS = '0x2222222222222222222222222222222222222222' as const;
const E18 = 10n ** 18n;

const delegate: Delegate = {
	address: DELEGATE_ADDRESS,
	name: 'Steady',
	interestRate: 50_000000000000000n, // 5%
	fee: 0.001,
	boldAmount: 1_000_000n * E18,
	constraints: {
		minInterestRate: 10_000000000000000n,
		maxInterestRate: 150_000000000000000n,
		minInterestRateChangePeriod: 3600n
	}
};

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockCalculateLeverageParams: ReturnType<typeof vi.fn>;
// What the exchange would pay now for the collateral the open buys
let mockQuoteSaleBack: ReturnType<typeof vi.fn>;
let mockPredictFee: ReturnType<typeof vi.fn>;
// The collateral's live price (null = none) and the wallet's ETH, for the gates
let livePrice: number | null;
let isShutdown: boolean;
let ethBalance: bigint | undefined;
// What the wallet holds of each branch's collateral: plenty
const collateralBalance = vi.fn((_branchId: number) => 10n ** 20n);
let collateral = 'eth';
// The branch's totals in the safety-mode state object; null = never read
let branchTotals: BranchTotals | null;

// Unmounting has to happen even when a test fails or times out: a page left
// mounted keeps its effects running into the next test.
let priceIsStale = false;
let cleanup: (() => void) | null = null;

// Mounting this page is heavy (it pulls the whole form tree), and a 5s default
// is tight once the rest of the suite is competing for the worker.
const MOUNT_TEST_TIMEOUT = 30_000;

// The quote waits for typing to pause (INPUT_DEBOUNCE_MS)
const QUOTE_WAIT = { timeout: 3000 };

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/multiply/[collateral]/+page.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, {
		target,
		props: { Inner: Page, flowContext: standInFlowContext(mockStartFlow) }
	});

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

function setInput(input: HTMLInputElement | null, value: string) {
	if (!input) throw new Error('no input');
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	flushSync();
}

function deposit(target: HTMLElement) {
	return target.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
}

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

function submit(target: HTMLElement) {
	const form = target.querySelector('form') as HTMLFormElement;
	form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

function summaryValue(target: HTMLElement, label: string) {
	const item = [...target.querySelectorAll('.summary-item')].find((el) =>
		el.querySelector('.summary-label')?.textContent?.trim().startsWith(label)
	);
	return item?.querySelector('.summary-value')?.textContent?.replace(/\s+/g, ' ').trim();
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function clickButton(root: ParentNode, text: string) {
	const button = [...root.querySelectorAll('button')].find((el) => el.textContent?.trim() === text);
	if (!button) throw new Error(`no button "${text}"`);
	button.click();
}

async function pickDelegate(target: HTMLElement) {
	clickButton(target, 'Delegate');
	await tick();
	clickButton(target, 'Choose a delegate');
	for (let i = 0; i < 5; i++) await tick();
	// The modal renders the delegate list once it is fetched
	clickButton(document.body, 'Choose');
	for (let i = 0; i < 5; i++) await tick();
}

describe('multiply form: preview and submit from the quote', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		collateral = 'eth';
		branchTotals = null;
		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockCalculateLeverageParams = vi.fn();
		// Its oracle value, at the $2,000 the price mock holds
		mockQuoteSaleBack = vi.fn(async (collateral: bigint) => collateral * 2000n);
		mockPredictFee = vi.fn().mockResolvedValue(0n);
		livePrice = 2000;
		isShutdown = false;
		ethBalance = undefined;
		collateralBalance.mockClear();

		vi.doMock('$app/state', () => ({
			page: {
				params: {
					get collateral() {
						return collateral;
					}
				},
				url: new URL('http://localhost/multiply/eth')
			}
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
						get ethBalance() {
							return ethBalance;
						},
						collateralBalance
					},
					prices: {
						getPrice: () => livePrice,
						getRawPrice: () => (livePrice === null ? undefined : BigInt(livePrice) * E18),
						isStale: () => priceIsStale
					},
					shutdown: { isBranchShutdown: () => isShutdown },
					safetyMode: { getBranchTotals: () => branchTotals },
					protocolStats: {
						bracketsReading: false,
						bracketsError: null,
						getDebtInFront: () => null,
						getAverageInterestRate: () => null,
						getRateChartData: () => [],
						refresh: vi.fn()
					},
					delegates: {
						knownDelegatesLoading: false,
						knownDelegatesError: null,
						getKnownDelegatesForBranch: () => [
							{ groupName: 'Steady', strategy: { address: DELEGATE_ADDRESS, name: '' } }
						],
						readDelegates: vi.fn().mockResolvedValue([delegate]),
						readDelegate: vi.fn().mockResolvedValue(delegate)
					},
					liquityStats: { getAvgInterestRate: () => null }
				}) satisfies StateMock
		);

		vi.doMock('#lib/internals/troves/fees.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
			predictOpenUpfrontFeeFor: mockPredictFee
		}));

		vi.doMock('#lib/internals/leverage/quotes.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/leverage/quotes.js')>()),
			calculateLeverageParams: mockCalculateLeverageParams,
			quoteSaleBack: mockQuoteSaleBack
		}));

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn()
		}));
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>()),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			getBalance: vi.fn().mockResolvedValue({ value: 10n ** 20n }),
			readContract: vi.fn().mockResolvedValue(10n ** 20n),
			writeContract: vi.fn()
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
		priceIsStale = false;
	});

	// An empty form showed a liquidation price of $0.00
	it(
		'shows — for the liquidation price until a deposit is typed',
		async () => {
			const target = await mountPage();

			expect(summaryValue(target, 'Liquidation Price')).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'marks the liquidation price when the price is the last one recorded',
		async () => {
			const open = async () => {
				const target = await mountPage();
				setInput(deposit(target), '5');
				setInput(target.querySelector('input[type="range"]'), '2');
				await vi.waitFor(() => expect(summaryValue(target, 'Liquidation Price')).toBeTruthy());
				return summaryValue(target, 'Liquidation Price');
			};

			expect(await open()).not.toContain('last recorded');
			cleanup?.();

			priceIsStale = true;
			expect(await open()).toContain('last recorded');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Live, wstETH 5 at 4.2x previewed 49,718.85 BOLD and "healthy" at the
	// oracle price, and signed 50,146.55 BOLD, which is at-risk. The
	// acknowledgment was skipped.
	it(
		'previews the debt the quote borrows, and asks to acknowledge the risk it brings',
		async () => {
			collateral = 'wsteth';
			// 16 wstETH flash loan, 32,000 BOLD at the oracle: LTV 76.19%, under
			// the 76.39% limit. The exchange quotes 0.9% more: LTV 76.88%.
			const quotedBold = (32_000n * E18 * 1009n) / 1000n;
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 16n * E18,
				boldAmount: quotedBold,
				totalDeposit: 21n * E18,
				priceImpact: 0.004
			});

			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '4.2');

			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe('32,288.00 BOLD'),
				QUOTE_WAIT
			);
			expect(mockCalculateLeverageParams).toHaveBeenLastCalledWith(5n * E18, 4.2, 1);
			expect(summaryValue(target, 'Price Impact')).toBe('0.40 %');
			expect(target.textContent).toContain('I understand the liquidation risk');
			expect(submitButton(target).disabled).toBe(true);

			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));

			const quotes = mockCalculateLeverageParams.mock.calls.length;
			submit(target);
			await tick();

			expect(mockStartFlow).toHaveBeenCalledTimes(1);
			const request = mockStartFlow.mock.calls[0]![0];
			expect(request.branchId).toBe(1);
			expect(request.collateralAmount).toBe(5n * E18);
			expect(request.flashLoanAmount).toBe(16n * E18);
			expect(request.boldAmount).toBe(quotedBold);
			// ...and shown once more before the wallet
			expect(mockStartFlow.mock.calls[0]![1].review).toEqual([
				{ label: 'Deposit', value: '5.0000 WSTETH' },
				{ label: 'Total collateral', value: '21.0000 WSTETH' },
				{ label: 'Debt', value: '32,288.00 BOLD' },
				{ label: 'Price impact', value: '0.40%' },
				{ label: 'Swap vs oracle price', value: '0.90% worse' },
				{ label: 'Left over from the swap', value: 'Returned to your wallet as WSTETH' },
				{ label: 'Loan to value', value: '76.9%' },
				{ label: 'Liquidation price', value: '$1,845.03' }
			]);
			// The quote on screen is the one sent; submit doesn't quote again
			expect(mockCalculateLeverageParams.mock.calls.length).toBe(quotes);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The exchange quotes nothing for a small trade when the pool has nothing
	// left to pay, and the figure then read 0.00 %
	it(
		'shows no price impact where the quote has none, on the page and in the review',
		async () => {
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 5n * E18,
				boldAmount: 10_050n * E18,
				totalDeposit: 10n * E18,
				priceImpact: null
			});
			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '2');

			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe('10,050.00 BOLD'),
				QUOTE_WAIT
			);
			expect(summaryValue(target, 'Price Impact')).toBe('—');

			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			submit(target);
			await tick();
			expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
				label: 'Price impact',
				value: '—'
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// A leveraged loan holds no BOLD, so it is left by selling collateral through
	// the same exchange. The form quoted the purchase alone: an rETH position
	// opened near the oracle price while the pool paid a fifth of it for rETH
	describe('the way back, quoted beside the open', () => {
		const openWith = async (saleBack: bigint) => {
			mockQuoteSaleBack.mockResolvedValue(saleBack);
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 5n * E18,
				boldAmount: 10_050n * E18,
				totalDeposit: 10n * E18,
				priceImpact: 0.001
			});
			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '2');
			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe('10,050.00 BOLD'),
				QUOTE_WAIT
			);
			return target;
		};

		it(
			'shows what selling the collateral bought would give up now, and says nothing more under 5%',
			async () => {
				// 5 ETH, worth $10,000, for 9,700 BOLD
				const target = await openWith(9700n * E18);

				expect(mockQuoteSaleBack).toHaveBeenLastCalledWith(5n * E18, 0);
				expect(summaryValue(target, 'Selling It Back vs Oracle Price')).toBe('3.00 % worse');
				expect(target.textContent).not.toContain('Hard to sell back right now');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'warns, in figures, when selling it back would give up 5% or more, and holds nothing back',
			async () => {
				const target = await openWith(1825n * E18);

				expect(summaryValue(target, 'Selling It Back vs Oracle Price')).toBe('81.75 % worse');
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					'Hard to sell back right now A leveraged position holds no BOLD: it is left by selling collateral through this exchange (lowering the leverage, or closing from collateral), unless its debt is repaid with BOLD from elsewhere. Right now the exchange would pay 1,825.00 BOLD for the 5.0000 ETH this swap buys, worth $ 10,000.00 at the oracle price: 81.75 % less.'
				);
				// Nothing to accept: the open's own swap is within 1% of the oracle
				expect(target.querySelector('input[type="checkbox"]')).toBeNull();
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says so when the exchange can’t fill the sale at all',
			async () => {
				const target = await openWith(0n);

				expect(summaryValue(target, 'Selling It Back vs Oracle Price')).toBe('100.00 % worse');
				expect(target.textContent!.replace(/\s+/g, ' ')).toContain(
					"Right now the exchange can't fill a sale of the 5.0000 ETH this swap buys at all."
				);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// The zapper buys at whatever the pool quotes, and nothing on chain holds an
	// open to the oracle: the form showed the pool's own price impact and no more
	describe('the swap, judged against the oracle', () => {
		// 5 ETH at 2x flash-loans 5 more, worth $10,000
		const openAt = async (bold: bigint) => {
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 5n * E18,
				boldAmount: bold * E18,
				totalDeposit: 10n * E18,
				priceImpact: 0.001
			});
			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '2');
			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe(`${bold.toLocaleString('en-US')}.00 BOLD`),
				QUOTE_WAIT
			);
			return target;
		};

		it(
			'shows how the swap stands against the oracle price, and says nothing more within 1%',
			async () => {
				const target = await openAt(10_050n);

				expect(summaryValue(target, 'Swap vs Oracle Price')).toBe('0.50 % worse');
				expect(target.textContent).not.toContain('Bought over the oracle price');
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says what the swap pays over the oracle value from 1%, without asking for anything',
			async () => {
				const target = await openAt(10_200n);

				const notice = target.textContent!.replace(/\s+/g, ' ');
				expect(notice).toContain('Bought over the oracle price');
				expect(notice).toContain(
					'This swap pays up to 10,200.00 BOLD for 5.0000 ETH, worth $ 10,000.00 at the oracle price: 2.00 % more, counting BOLD at $1 as the protocol does. A smaller position, or less leverage, moves the pool less.'
				);
				expect(target.querySelector('input[type="checkbox"]')).toBeNull();
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'opens at a swap that pays 5% or more over it only once the user has accepted it',
			async () => {
				const target = await openAt(10_600n);
				expect(summaryValue(target, 'Swap vs Oracle Price')).toBe('6.00 % worse');
				expect(target.textContent).toContain('I understand what this swap gives up');
				await tick();
				expect(submitButton(target).disabled).toBe(true);

				target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				submit(target);
				await tick();

				expect(mockStartFlow.mock.calls[0]![0].boldAmount).toBe(10_600n * E18);
				expect(mockStartFlow.mock.calls[0]![1].review).toContainEqual({
					label: 'Swap vs oracle price',
					value: '6.00% worse'
				});
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'asks again once the open is confirmed and the same swap comes back',
			async () => {
				const target = await openAt(10_600n);
				target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				submit(target);
				await tick();
				await landFlow(mockStartFlow.mock.calls[0]!);

				setInput(deposit(target), '5');
				await vi.waitFor(
					() => expect(summaryValue(target, 'Debt')).toBe('10,600.00 BOLD'),
					QUOTE_WAIT
				);
				expect(target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(
					false
				);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// What a confirmed open changes on this page: the deposit field (the
	// collateral it spent is the wallet state object's to read again)
	it(
		'clears the deposit once the open is confirmed',
		async () => {
			collateral = 'wsteth';
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 16n * E18,
				boldAmount: (32_000n * E18 * 1009n) / 1000n,
				totalDeposit: 21n * E18,
				priceImpact: 0.004
			});
			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '4.2');
			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe('32,288.00 BOLD'),
				QUOTE_WAIT
			);
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			submit(target);
			await tick();
			expect(mockStartFlow).toHaveBeenCalledTimes(1);

			await landFlow(mockStartFlow.mock.calls[0]);

			await vi.waitFor(() => expect(deposit(target)!.value).toBe(''));
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens (the LST allowance,
	// the swap), so a failure there has no transaction UI to show it; and until
	// it returns a second click would start a second flow
	describe('starting the flow', () => {
		async function ready() {
			collateral = 'wsteth';
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 16n * E18,
				boldAmount: (32_000n * E18 * 1009n) / 1000n,
				totalDeposit: 21n * E18,
				priceImpact: 0.004
			});
			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '4.2');
			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe('32,288.00 BOLD'),
				QUOTE_WAIT
			);
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			return target;
		}

		it(
			'says why the flow could not be prepared, and submits again',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				mockStartFlow.mockRejectedValueOnce(new Error('swap quote failed'));
				const target = await ready();

				submit(target);
				await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: swap quote failed'
				);
				expect(submitButton(target).disabled).toBe(false);

				submit(target);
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

				submit(target);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(true));
				expect(submitButton(target).textContent).toContain('Processing...');
				// The fields hold still too: a changed deposit mid-flow is not the one quoted
				expect(deposit(target)!.disabled).toBe(true);

				release(true);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(deposit(target)!.disabled).toBe(false);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// What decides whether the position can be opened, each pinned on its own
	// (backlog N45: the logic is about to move out of the page)
	describe('what lets the position be opened', () => {
		// 5 ETH at 2x on a $2,000 oracle: 10 ETH against 10,000 BOLD, 200%
		const quoted = (overrides: Partial<{ boldAmount: bigint }> = {}) => ({
			flashLoanAmount: 5n * E18,
			boldAmount: 10_000n * E18,
			totalDeposit: 10n * E18,
			priceImpact: 0.001,
			...overrides
		});

		async function ready(deposit_ = '5') {
			mockCalculateLeverageParams.mockResolvedValue(quoted());
			const target = await mountPage();
			setInput(deposit(target), deposit_);
			setInput(target.querySelector('input[type="range"]'), '2');
			return target;
		}
		const open = async (target: HTMLElement) =>
			vi.waitFor(() => expect(submitButton(target).disabled).toBe(false), QUOTE_WAIT);
		// The quote is taken once typing pauses; a button disabled before it
		// arrives says nothing about the gate under test. The debt row is no
		// sign of it (the oracle estimate gives the same figure), the price
		// impact is.
		const quoteLanded = (target: HTMLElement) =>
			vi.waitFor(() => expect(summaryValue(target, 'Price Impact')).toBe('0.10 %'), QUOTE_WAIT);
		const maxButton = (target: HTMLElement) =>
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Max')!;

		it(
			'can be opened when nothing is wrong',
			async () => {
				await open(await ready());
			},
			MOUNT_TEST_TIMEOUT
		);

		describe('Max', () => {
			it(
				'leaves the gas deposit and some for gas on the ETH branch',
				async () => {
					const target = await mountPage();
					await vi.waitFor(() => expect(maxButton(target)).toBeDefined());

					maxButton(target).click();
					await tick();

					// 100 ETH, less the 0.0375 ETH gas deposit and 0.01 ETH for gas
					expect(deposit(target)!.value).toBe('99.9525');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'is the whole token balance on an LST branch',
				async () => {
					collateral = 'wsteth';
					const target = await mountPage();
					await vi.waitFor(() => expect(maxButton(target)).toBeDefined());

					maxButton(target).click();
					await tick();

					expect(deposit(target)!.value).toBe('100');
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('the deposit', () => {
			it(
				'must leave room for the gas deposit on the ETH branch',
				async () => {
					const target = await ready('100');
					await vi.waitFor(() =>
						expect(target.textContent).toContain('also takes a 0.0375 ETH gas deposit')
					);
					await quoteLanded(target);
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'must not be more than the wallet holds',
				async () => {
					const target = await ready('100.5');
					await vi.waitFor(() => expect(target.textContent).toContain('Insufficient ETH balance'));
					await quoteLanded(target);
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'needs the gas deposit in ETH on top of the token on an LST branch',
				async () => {
					collateral = 'wsteth';
					ethBalance = 10n ** 16n; // 0.01 ETH
					const target = await ready();
					await vi.waitFor(() => expect(target.textContent).toContain('Not enough ETH'));
					await quoteLanded(target);
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('the branch of the page', () => {
			it(
				'asks the wallet for the balance of that branch’s collateral, not the ETH branch’s',
				async () => {
					collateral = 'wsteth';
					await mountPage();

					await vi.waitFor(() => expect(collateralBalance).toHaveBeenCalledWith(1));
					expect(collateralBalance).not.toHaveBeenCalledWith(0);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'predicts the upfront fee on that branch',
				async () => {
					collateral = 'reth';
					await ready();

					await vi.waitFor(() => expect(mockPredictFee).toHaveBeenCalled(), QUOTE_WAIT);
					expect(mockPredictFee.mock.calls[0]![0]).toBe(2);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'sends an unknown collateral to the ETH form',
				async () => {
					collateral = 'doge';
					await mountPage();
					const { goto } = await import('$app/navigation');

					await vi.waitFor(() =>
						expect(vi.mocked(goto)).toHaveBeenCalledWith('/multiply/eth/', { replace: true })
					);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('risk', () => {
			it(
				'never opens a position that is already liquidatable',
				async () => {
					// 10 ETH ($20,000) against 21,000 BOLD: 95%, under the 110% minimum
					mockCalculateLeverageParams.mockResolvedValue(quoted({ boldAmount: 21_000n * E18 }));
					const target = await mountPage();
					setInput(deposit(target), '5');
					setInput(target.querySelector('input[type="range"]'), '2');
					await vi.waitFor(
						() => expect(summaryValue(target, 'Debt')).toBe('21,000.00 BOLD'),
						QUOTE_WAIT
					);

					expect(target.querySelector('input[type="checkbox"]')).toBeNull();
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('the rate', () => {
			// After the deposit and the liquidation price
			const rateInput = (target: HTMLElement) =>
				[...target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')].at(-1)!;

			it.each(['0', '0.1', '251', '5.x'])(
				'refuses a typed rate of %s',
				async (rate) => {
					const target = await ready();
					await open(target);

					setInput(rateInput(target), rate);
					await tick();

					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			// The field says why, beside the disabled button
			it(
				'says why a typed rate is refused',
				async () => {
					const target = await ready();
					await open(target);

					const rateInput = [
						...target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')
					].at(-1)!;
					setInput(rateInput, '5.x');
					await tick();

					expect(target.textContent).toContain('Enter a number');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'opens into the delegate’s batch, and into none with a typed rate',
				async () => {
					const manual = await ready();
					await open(manual);
					submit(manual);
					await tick();
					expect(mockStartFlow.mock.calls[0]![0].batchManager).toBeUndefined();
					cleanup?.();

					const delegated = await ready();
					await open(delegated);
					await pickDelegate(delegated);
					await open(delegated);
					submit(delegated);
					await tick();
					expect(mockStartFlow.mock.calls[1]![0].batchManager).toBe(DELEGATE_ADDRESS);
				},
				MOUNT_TEST_TIMEOUT
			);

			// The page showed the typed field as the delegate's rate
			it(
				'shows the picked delegate’s own rate, whatever is typed after the pick',
				async () => {
					const target = await ready();
					await open(target);
					await pickDelegate(target);
					expect(summaryValue(target, 'Interest Rate')).toBe('5.00 %');

					clickButton(target, 'Manual');
					await tick();
					setInput(
						[...target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')].at(-1)!,
						'10'
					);
					await tick();
					expect(summaryValue(target, 'Interest Rate')).toBe('10.00 %');

					clickButton(target, 'Delegate');
					await tick();
					expect(summaryValue(target, 'Interest Rate')).toBe('5.00 %');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'wants a delegate picked once Delegate is chosen, and then lets it open',
				async () => {
					const target = await ready();
					await open(target);

					clickButton(target, 'Delegate');
					await tick();
					expect(submitButton(target).disabled).toBe(true);

					await pickDelegate(target);
					await open(target);
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'predicts the fee for the delegate’s batch, not a plain rate',
				async () => {
					const target = await ready();
					await open(target);
					await pickDelegate(target);

					await vi.waitFor(
						() =>
							expect(mockPredictFee).toHaveBeenCalledWith(
								0,
								10_000n * E18,
								50_000000000000000n,
								DELEGATE_ADDRESS
							),
						QUOTE_WAIT
					);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('the swap quote', () => {
			it(
				'says Quoting on the button until the quote arrives',
				async () => {
					let release!: (quote: ReturnType<typeof quoted>) => void;
					mockCalculateLeverageParams.mockReturnValue(
						new Promise((resolve) => (release = resolve))
					);
					const target = await mountPage();
					setInput(deposit(target), '5');
					setInput(target.querySelector('input[type="range"]'), '2');
					await vi.waitFor(
						() => expect(submitButton(target).textContent).toContain('Quoting...'),
						QUOTE_WAIT
					);
					expect(submitButton(target).disabled).toBe(true);

					release(quoted());
					await open(target);
					expect(submitButton(target).textContent).toContain('Open Leveraged Position');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'says when the swap cannot be quoted, and stays closed',
				async () => {
					const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
					mockCalculateLeverageParams.mockRejectedValue(new Error('rpc down'));
					const target = await mountPage();
					setInput(deposit(target), '5');
					setInput(target.querySelector('input[type="range"]'), '2');

					await vi.waitFor(
						() => expect(target.textContent).toContain('Quote unavailable'),
						QUOTE_WAIT
					);
					expect(submitButton(target).disabled).toBe(true);
					logged.mockRestore();
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		describe('what the page does not know', () => {
			it(
				'cannot open on a shut-down branch',
				async () => {
					isShutdown = true;
					const target = await ready();
					// Past the INPUT_DEBOUNCE_MS the quote waits for typing to pause
					await new Promise((resolve) => setTimeout(resolve, 600));

					// No quote is taken for a shut-down branch either
					expect(mockCalculateLeverageParams).not.toHaveBeenCalled();
					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);

			// Past liquidation it is the risk that is said, not the batch minimum
			it(
				'does not blame the batch for a position that is already liquidatable',
				async () => {
					// 10 ETH ($20,000) against 21,000 BOLD: 95%, under the 110% minimum
					mockCalculateLeverageParams.mockResolvedValue(quoted({ boldAmount: 21_000n * E18 }));
					const target = await mountPage();
					setInput(deposit(target), '5');
					setInput(target.querySelector('input[type="range"]'), '2');
					await vi.waitFor(
						() => expect(summaryValue(target, 'Debt')).toBe('21,000.00 BOLD'),
						QUOTE_WAIT
					);
					await pickDelegate(target);

					expect(target.textContent).not.toContain('Not enough collateral for a batch');
				},
				MOUNT_TEST_TIMEOUT
			);

			// Without a price the collateral is worth nothing to the page, which is
			// no shortfall against the batch's minimum
			it(
				'does not call a missing price a shortfall for a delegated open',
				async () => {
					livePrice = null;
					const target = await ready();
					await pickDelegate(target);
					await vi.waitFor(
						() => expect(mockCalculateLeverageParams).toHaveBeenCalled(),
						QUOTE_WAIT
					);
					await tick();

					expect(target.textContent).toContain('Price Unavailable');
					expect(target.textContent).not.toContain('Not enough collateral for a batch');
				},
				MOUNT_TEST_TIMEOUT
			);

			it(
				'cannot open without a live price',
				async () => {
					livePrice = null;
					const target = await ready();
					// The summary is hidden without a price; the quote still lands
					await vi.waitFor(
						() => expect(mockCalculateLeverageParams).toHaveBeenCalled(),
						QUOTE_WAIT
					);
					await tick();

					expect(submitButton(target).disabled).toBe(true);
				},
				MOUNT_TEST_TIMEOUT
			);
		});

		// A figure that flickers to a dash on every change reads as a failure
		it(
			'keeps the last upfront fee on screen while the next one is predicted',
			async () => {
				mockPredictFee.mockResolvedValueOnce(100n * E18);
				const target = await ready();
				await vi.waitFor(
					() => expect(summaryValue(target, 'Upfront Fee')).toBe('100.00 BOLD'),
					QUOTE_WAIT
				);

				mockPredictFee.mockReturnValueOnce(new Promise(() => {}));
				mockCalculateLeverageParams.mockResolvedValue(quoted({ boldAmount: 10_500n * E18 }));
				setInput(deposit(target), '5.1');
				await vi.waitFor(() => expect(mockPredictFee).toHaveBeenCalledTimes(2), QUOTE_WAIT);

				expect(summaryValue(target, 'Upfront Fee')).toBe('100.00 BOLD');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The contract asks 2,000 BOLD of the debt with the fee on it. 1 ETH at 2x
		// here borrows 1,999 BOLD
		it(
			'opens from 2,000 BOLD of debt, the upfront fee counted, and not a wei under',
			async () => {
				const small = {
					flashLoanAmount: E18,
					boldAmount: 1_999n * E18,
					totalDeposit: 2n * E18,
					priceImpact: 0.001
				};
				const withFee = async (fee: bigint) => {
					mockPredictFee.mockResolvedValue(fee);
					const target = await ready('1');
					mockCalculateLeverageParams.mockResolvedValue(small);
					await vi.waitFor(
						() => expect(summaryValue(target, 'Upfront Fee')).toBe('1.00 BOLD'),
						QUOTE_WAIT
					);
					return target;
				};

				const target = await withFee(E18 - 1n);
				await quoteLanded(target);
				expect(submitButton(target).disabled).toBe(true);
				cleanup?.();

				await open(await withFee(E18));
			},
			MOUNT_TEST_TIMEOUT
		);

		// The branch is judged with the fee the position will be charged
		it(
			'counts the upfront fee when it checks the branch’s collateral ratio',
			async () => {
				// 1,000 ETH at $2,000 against 1,336,000 BOLD: 149.7%. This position adds
				// 10 ETH against 10,000 BOLD and leaves 150.07%: just over. A 1,000 BOLD
				// fee takes it to 149.96%.
				branchTotals = {
					totalColl: 1000n * E18,
					totalDebt: 1_336_000n * E18,
					price: 2000n * E18,
					ccr: 15n * 10n ** 17n
				};
				mockPredictFee.mockResolvedValue(1000n * E18);
				const target = await ready();

				await vi.waitFor(
					() => expect(target.textContent).toContain('Branch collateral ratio too low'),
					QUOTE_WAIT
				);
				await quoteLanded(target);
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// A batch needs MCR + BCR, 130% on wstETH, and the open reverts
	// ICRBelowMCRPlusBCR under it. The slider stops short, but the quote
	// can carry the debt past it.
	it(
		'refuses a delegated open the quote puts under 130%',
		async () => {
			collateral = 'wsteth';
			// 21 wstETH ($42,000) against 32,400 BOLD: 129.6%, at risk
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 16n * E18,
				boldAmount: 32_400n * E18,
				totalDeposit: 21n * E18,
				priceImpact: 0.004
			});

			const target = await mountPage();
			setInput(deposit(target), '5');
			setInput(target.querySelector('input[type="range"]'), '4.2');
			await vi.waitFor(
				() => expect(summaryValue(target, 'Debt')).toBe('32,400.00 BOLD'),
				QUOTE_WAIT
			);
			target.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));

			await pickDelegate(target);

			expect(target.textContent).toContain(
				'Loans in a batch need a collateral ratio of at least 130%.'
			);
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// rETH quotes revert from a 50 rETH flash loan, and the page showed a valid
	// summary until submit
	it(
		"says when the exchange can't fill the size, and can't be submitted",
		async () => {
			// The class the page sees: modules are reset for every test
			const { InsufficientLiquidityError } = await import('#lib/internals/leverage/quotes.js');
			mockCalculateLeverageParams.mockRejectedValue(new InsufficientLiquidityError());

			const target = await mountPage();
			setInput(deposit(target), '50');

			await vi.waitFor(
				() => expect(target.textContent).toContain('Not enough liquidity for this size'),
				QUOTE_WAIT
			);
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A 2 ETH/5x quote submitted with 1 ETH lands on the MCR
	it(
		'never submits a quote taken for a deposit that has since changed',
		async () => {
			let releaseFirst: (quote: unknown) => void = () => {};
			mockCalculateLeverageParams
				.mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValueOnce({
					flashLoanAmount: E18,
					boldAmount: 2000n * E18,
					totalDeposit: 2n * E18,
					priceImpact: 0
				});

			const target = await mountPage();
			setInput(deposit(target), '2');
			await vi.waitFor(
				() => expect(mockCalculateLeverageParams).toHaveBeenCalledTimes(1),
				QUOTE_WAIT
			);

			// The user shrinks the deposit while the first quote is in flight
			setInput(deposit(target), '1');
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false), QUOTE_WAIT);
			expect(mockCalculateLeverageParams).toHaveBeenLastCalledWith(E18, 2, 0);

			// The quote for 2 ETH lands late
			releaseFirst({
				flashLoanAmount: 2n * E18,
				boldAmount: 4000n * E18,
				totalDeposit: 4n * E18,
				priceImpact: 0
			});
			await tick();

			submit(target);
			await tick();

			const request = mockStartFlow.mock.calls[0]![0];
			expect(request.collateralAmount).toBe(E18);
			expect(request.flashLoanAmount).toBe(E18);
			expect(request.boldAmount).toBe(2000n * E18);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads comma decimals exactly in the deposit and the rate',
		async () => {
			// parseFloat('1,5') is 1 and parseEther('1,5') throws, so the old form
			// previewed 1 ETH and quoted a deposit of 0
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 15n * 10n ** 17n,
				boldAmount: 3000n * E18,
				totalDeposit: 3n * E18,
				priceImpact: 0
			});

			const target = await mountPage();
			const [depositInput, rate] = [
				...target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')
			].filter((input) => !input.closest('.liquidation-price'));
			setInput(depositInput!, '1,5');
			setInput(rate!, '5,6');

			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false), QUOTE_WAIT);
			expect(mockCalculateLeverageParams).toHaveBeenLastCalledWith(15n * 10n ** 17n, 2, 0);

			submit(target);
			await tick();

			const request = mockStartFlow.mock.calls[0]![0];
			expect(request.collateralAmount).toBe(15n * 10n ** 17n);
			expect(request.interestRate).toBe(56n * 10n ** 15n);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The wallet holds 100 ETH; the open reverted on anything more
	it(
		'says when the deposit is more than the wallet holds',
		async () => {
			const target = await mountPage();
			setInput(deposit(target), '150');

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient ETH balance'));
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'flags a deposit that is not a number and does not quote it',
		async () => {
			const target = await mountPage();

			setInput(deposit(target), '1abc');
			await vi.waitFor(() => expect(target.textContent).toContain('Enter a number'));

			// Past the quote's debounce
			await new Promise((resolve) => setTimeout(resolve, 600));
			expect(mockCalculateLeverageParams).not.toHaveBeenCalled();
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);
	// Upstream's "Redemptions in a nutshell", after the interest rate it
	// explains
	it(
		'explains redemptions right after the interest rate',
		async () => {
			const target = await mountPage();
			const box = target.querySelector('.redemption-info')!;

			expect(box.querySelector('h3')?.textContent).toBe('Redemptions in a nutshell');
			expect(box.previousElementSibling?.classList.contains('interest-rate-field')).toBe(true);
			const link = box.querySelector('a')!;
			expect([link.href, link.target, link.rel]).toEqual([
				'https://docs.liquity.org/v2-faq/redemptions-and-delegation',
				'_blank',
				'noopener noreferrer'
			]);
		},
		MOUNT_TEST_TIMEOUT
	);

	describe('leverage bounds and the liquidation-price field', () => {
		const sliderValue = (target: HTMLElement) =>
			target.querySelector('.slider-value')?.textContent?.trim();
		const liquidationField = (target: HTMLElement) =>
			target.querySelector<HTMLInputElement>('.liquidation-price input')!;

		// The slider stopped at 5x, though ETH's opening limit is 6x
		it(
			"reaches ETH's 6.0x opening limit",
			async () => {
				const target = await mountPage();
				const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;

				expect(Number(slider.max)).toBeCloseTo(6, 6);
				setInput(slider, slider.max);
				await vi.waitFor(() => expect(sliderValue(target)).toBe('6.0x'));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'keeps the LST limit at 4.2x',
			async () => {
				collateral = 'wsteth';
				const target = await mountPage();
				const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;

				expect(Number(slider.max)).toBeCloseTo(4.235, 3);
			},
			MOUNT_TEST_TIMEOUT
		);

		// $2,000 at 110%: 3x liquidates at $1,466.67, and 2x (the default) at $1,100
		it(
			'sets the leverage from a typed liquidation price',
			async () => {
				const target = await mountPage();
				const field = liquidationField(target);
				expect(field.value).toBe('1100.00');

				field.dispatchEvent(new FocusEvent('focus'));
				setInput(field, '1466.67');
				await vi.waitFor(() => expect(sliderValue(target)).toBe('3.0x'));

				// No leverage gets past price × MCR, so it asks for the most
				setInput(field, '2500');
				await vi.waitFor(() => expect(sliderValue(target)).toBe('6.0x'));

				// Too low for the 1.1x minimum
				setInput(field, '10');
				await vi.waitFor(() => expect(sliderValue(target)).toBe('1.1x'));
				// What was typed stays while the field has focus
				expect(field.value).toBe('10');
			},
			MOUNT_TEST_TIMEOUT
		);

		// $2,000 at 120%: 2x (the default) liquidates at $1,200, and 3x at $1,600
		it(
			"works from the branch's own MCR",
			async () => {
				collateral = 'wsteth';
				const target = await mountPage();
				const field = liquidationField(target);
				expect(field.value).toBe('1200.00');

				field.dispatchEvent(new FocusEvent('focus'));
				setInput(field, '1600');
				await vi.waitFor(() => expect(sliderValue(target)).toBe('3.0x'));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			"shows the previewed position's liquidation price when not being typed in",
			async () => {
				mockCalculateLeverageParams.mockResolvedValue({
					flashLoanAmount: E18,
					boldAmount: 2200n * E18,
					totalDeposit: 2n * E18,
					priceImpact: 0
				});
				const target = await mountPage();
				setInput(deposit(target), '1');

				// 2,200 BOLD × 110% over 2 ETH
				await vi.waitFor(() => expect(liquidationField(target).value).toBe('1210.00'), QUOTE_WAIT);
			},
			MOUNT_TEST_TIMEOUT
		);
	});
	// Below CCR, a new position has to bring the branch back to CCR
	// (BorrowerOperations :360); the open reverted TCRBelowCCR
	describe('below the critical collateral ratio', () => {
		// 1,000 ETH at $2,000 against 1.4M BOLD: 142.8%, under 150%
		const belowCcr: BranchTotals = {
			totalColl: 1000n * E18,
			totalDebt: 1_400_000n * E18,
			price: 2000n * E18,
			ccr: 15n * 10n ** 17n
		};

		function quoteTwoX() {
			// 5 ETH at 2x: 10 ETH of collateral against 10,000 BOLD
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 5n * E18,
				boldAmount: 10_000n * E18,
				totalDeposit: 10n * E18,
				priceImpact: 0.001
			});
		}

		it(
			'refuses a position that leaves the branch under CCR',
			async () => {
				branchTotals = belowCcr;
				quoteTwoX();
				const target = await mountPage();
				setInput(deposit(target), '5');
				setInput(target.querySelector('input[type="range"]'), '2');

				await vi.waitFor(
					() => expect(summaryValue(target, 'Debt')).toBe('10,000.00 BOLD'),
					QUOTE_WAIT
				);
				expect(target.textContent).toContain('Branch collateral ratio too low');
				expect(target.textContent).toContain('would leave it at 143.2%');
				expect(submitButton(target).disabled).toBe(true);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'leaves the same position alone when the branch is above CCR',
			async () => {
				branchTotals = { ...belowCcr, totalDebt: 1_200_000n * E18 };
				quoteTwoX();
				const target = await mountPage();
				setInput(deposit(target), '5');
				setInput(target.querySelector('input[type="range"]'), '2');

				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false), QUOTE_WAIT);
				expect(target.textContent).not.toContain('Branch collateral ratio too low');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
