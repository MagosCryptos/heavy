import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The multiply form quotes the flash loan against the deposit on screen, and
 * the quote is a round trip to the chain. If the deposit is edited during it,
 * pairing the new deposit with the old quote opens a position at a leverage
 * nobody asked for — a 2 ETH/5x quote submitted with 1 ETH lands on the MCR.
 *
 * These tests drive the page's submit path with a quote we can hold open.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockCalculateLeverageParams: ReturnType<typeof vi.fn>;

// Unmounting has to happen even when a test fails or times out: a page left
// mounted keeps its effects running into the next test.
let cleanup: (() => void) | null = null;

// Mounting this page is heavy (it pulls the whole form tree), and a 5s default
// is tight once the rest of the suite is competing for the worker.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/multiply/[collateral]/+page.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Page, { target, props: {} });

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

function setInput(target: HTMLElement, selector: string, value: string) {
	const input = target.querySelector(selector) as HTMLInputElement;
	if (!input) throw new Error(`no element for ${selector}`);
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('multiply form: quote / submit consistency', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockCalculateLeverageParams = vi.fn();

		vi.doMock('$app/state', () => ({
			page: { params: { collateral: 'eth' }, url: new URL('http://localhost/multiply/eth') }
		}));

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				isSafe: false,
				chainId: 1,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			prices: { getPrice: () => 2000 },
			shutdown: { isBranchShutdown: () => false },
			protocolStats: {
				loading: false,
				lastUpdated: new Date(),
				error: null,
				getDebtInFront: () => null,
				getAverageInterestRate: () => null,
				getRateChartData: () => [],
				getBrackets: () => [],
				fetchStats: vi.fn()
			},
			delegates: { known: [], loading: false, fetchDelegates: vi.fn() },
			liquityStats: { ensureLoaded: vi.fn(), getAvgInterestRate: () => null }
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: mockStartFlow, isOpen: false, flow: null },
			predictOpenUpfrontFeeFor: vi.fn().mockResolvedValue(0n),
			getOpenLeverageFlowDefinition: vi.fn(() => ({
				title: 'Open',
				getSteps: vi.fn(),
				getSuccessMessage: () => 'ok'
			}))
		}));

		vi.doMock('#lib/leverage/quotes.js', () => ({
			calculateLeverageParams: mockCalculateLeverageParams
		}));

		vi.doMock('@wagmi/core', () => ({
			getBalance: vi.fn().mockResolvedValue({ value: 10n ** 20n }),
			readContract: vi.fn().mockResolvedValue(10n ** 20n),
			writeContract: vi.fn(),
			waitForTransactionReceipt: vi.fn()
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'submits the deposit the quote was built from, not a later edit',
		async () => {
			// Hold the quote open so the deposit can be edited mid-flight.
			let releaseQuote: (params: unknown) => void = () => {};
			mockCalculateLeverageParams.mockReturnValue(
				new Promise((resolve) => {
					releaseQuote = resolve;
				})
			);

			const target = await mountPage();

			setInput(target, 'input[inputmode="decimal"]', '2');
			await tick();

			const form = target.querySelector('form') as HTMLFormElement;
			form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();

			expect(mockCalculateLeverageParams).toHaveBeenCalledWith(
				10n ** 18n * 2n,
				expect.any(Number),
				0
			);

			// The user shrinks the deposit while the quote is in flight.
			setInput(target, 'input[inputmode="decimal"]', '1');
			await tick();

			releaseQuote({
				flashLoanAmount: 10n ** 18n * 2n,
				boldAmount: 4000n * 10n ** 18n,
				totalDeposit: 10n ** 18n * 4n,
				priceImpact: 0
			});
			await tick();
			await tick();

			// Before the fix this started a flow carrying 1 ETH of collateral against
			// a flash loan quoted for 2 ETH — a 3x position from a 2x request.
			expect(mockStartFlow).not.toHaveBeenCalled();
			// ...and the user is told why, rather than the form silently doing nothing.
			expect(target.textContent).toContain('changed while we were quoting');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'submits normally when nothing changes during the quote',
		async () => {
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 10n ** 18n * 2n,
				boldAmount: 4000n * 10n ** 18n,
				totalDeposit: 10n ** 18n * 4n,
				priceImpact: 0
			});

			const target = await mountPage();

			setInput(target, 'input[inputmode="decimal"]', '2');
			await tick();

			const form = target.querySelector('form') as HTMLFormElement;
			form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();
			await tick();

			expect(mockStartFlow).toHaveBeenCalledTimes(1);
			const request = mockStartFlow.mock.calls[0][0];
			expect(request.collateralAmount).toBe(10n ** 18n * 2n);
			expect(request.flashLoanAmount).toBe(10n ** 18n * 2n);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads comma decimals exactly in the deposit and the rate',
		async () => {
			// parseFloat('1,5') is 1 and parseEther('1,5') throws, so the old form
			// previewed 1 ETH and quoted a deposit of 0
			mockCalculateLeverageParams.mockResolvedValue({
				flashLoanAmount: 10n ** 18n,
				boldAmount: 3000n * 10n ** 18n,
				totalDeposit: 25n * 10n ** 17n,
				priceImpact: 0
			});

			const target = await mountPage();
			const [deposit, rate] = target.querySelectorAll<HTMLInputElement>(
				'input[inputmode="decimal"]'
			);
			for (const [input, value] of [
				[deposit!, '1,5'],
				[rate!, '5,6']
			] as const) {
				input.value = value;
				input.dispatchEvent(new Event('input', { bubbles: true }));
			}
			await tick();

			const form = target.querySelector('form') as HTMLFormElement;
			form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();
			await tick();

			expect(mockCalculateLeverageParams).toHaveBeenCalledWith(
				15n * 10n ** 17n,
				expect.any(Number),
				0
			);
			const request = mockStartFlow.mock.calls[0][0];
			expect(request.collateralAmount).toBe(15n * 10n ** 17n);
			expect(request.interestRate).toBe(56n * 10n ** 15n);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'flags a deposit that is not a number and does not quote it',
		async () => {
			const target = await mountPage();

			setInput(target, 'input[inputmode="decimal"]', '1abc');
			await tick();

			expect(target.textContent).toContain('Enter a number');
			const form = target.querySelector('form') as HTMLFormElement;
			form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();
			expect(mockCalculateLeverageParams).not.toHaveBeenCalled();
		},
		MOUNT_TEST_TIMEOUT
	);
});
