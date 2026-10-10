import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The borrow form turns typed text into the open's calldata. These tests
 * drive its submit path with the flow stubbed and check the amounts and the
 * rate it sends.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

let mockStartFlow: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/borrow/[collateral]/+page.svelte')).default;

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

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// Deposit, borrow and rate, in page order
function fill(target: HTMLElement, values: [string, string, string]) {
	const inputs = target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]');
	expect(inputs).toHaveLength(3);
	values.forEach((value, i) => {
		inputs[i]!.value = value;
		inputs[i]!.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

describe('borrow form: typed amounts to calldata', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);

		vi.doMock('$app/state', () => ({
			page: { params: { collateral: 'eth' }, url: new URL('http://localhost/borrow/eth') }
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
			prices: { formattedPrices: { ETH: 2500 } },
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
			getOpenBorrowFlowDefinition: vi.fn(() => ({
				title: 'Open',
				getSteps: vi.fn(),
				getSuccessMessage: () => 'ok'
			}))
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
		'sends exactly what was typed, comma decimals included',
		async () => {
			const target = await mountPage();
			// parseFloat reads '1,5' as 1 and parseEther('1,5') throws; the rate
			// went through parseEther((5.6 / 100).toString()) = 55999999999999994
			fill(target, ['1,5', '2000,5', '5.6']);
			await tick();

			expect(submitButton(target).disabled).toBe(false);
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
			await tick();
			await tick();

			expect(mockStartFlow).toHaveBeenCalledTimes(1);
			expect(mockStartFlow.mock.calls[0][0]).toMatchObject({
				flowId: 'openBorrow',
				branchId: 0,
				collateralAmount: 15n * 10n ** 17n,
				borrowAmount: 20005n * 10n ** 17n,
				interestRate: 56n * 10n ** 15n
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'flags text that is not a number and keeps the form from submitting',
		async () => {
			const target = await mountPage();
			fill(target, ['1abc', '2000', '5']);
			await tick();

			expect(target.textContent).toContain('Enter a number');
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);
});
