import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { flushSync } from 'svelte';
import type { Delegate } from '#lib/types/index.js';
import type { StateMock } from '../../mocks/stateMock.js';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * SvelteKit reuses the borrow and multiply pages when only the collateral
 * changes, so what the form held for one branch stayed on screen for the
 * next: a delegate that manages another branch's troves, a risk
 * acknowledgment given for another branch's numbers, a leverage factor the
 * new branch can't reach.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const DELEGATE_ADDRESS = '0x2222222222222222222222222222222222222222' as const;
const E18 = 10n ** 18n;

const delegate: Delegate = {
	id: 'steady',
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

let params: { collateral: string };
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage(route: 'borrow' | 'multiply') {
	const { mount, unmount } = await import('svelte');
	const Page = (await import(`../../../src/routes/${route}/[collateral]/+page.svelte`)).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, { target, props: { Inner: Page, flowContext } });

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};

	return target;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle() {
	for (let i = 0; i < 5; i++) await tick();
	flushSync();
}

function setInput(input: HTMLInputElement, value: string) {
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	flushSync();
}

function clickButton(root: ParentNode, text: string) {
	const button = [...root.querySelectorAll('button')].find((el) => el.textContent?.trim() === text);
	if (!button) throw new Error(`no button "${text}"`);
	button.click();
}

async function pickDelegate(target: HTMLElement) {
	clickButton(target, 'Delegate');
	await tick();
	clickButton(target, 'Choose a delegate');
	await settle();
	// The modal renders the delegate list once it is fetched
	clickButton(document.body, 'Choose');
	await settle();
}

describe('switching collateral on a form that stays mounted', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		// Imported after the reset, so the page and this state share one Svelte
		// runtime and the page can track the param
		const { createReactiveState } = await import('../../mocks/reactiveState.svelte.js');
		params = createReactiveState({ collateral: 'eth' });

		vi.doMock('$app/state', () => ({
			page: { params, url: new URL('http://localhost/') }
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
						collateralBalance: () => 10n ** 20n
					},
					prices: {
						formattedPrices: { ETH: 2500, WSTETH: 3000, RETH: 2800 },
						getPrice: () => 2000,
						getRawPrice: () => 2000n * 10n ** 18n,
						isStale: () => false
					},
					shutdown: { isBranchShutdown: () => false },
					safetyMode: { getBranchTotals: () => null },
					protocolStats: {
						bracketsLoading: false,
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
						readDelegate: vi.fn()
					},
					liquityStats: { getAvgInterestRate: () => null }
				}) satisfies StateMock
		);

		flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
		vi.doMock('#lib/internals/troves/fees.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
			predictOpenUpfrontFeeFor: vi.fn().mockResolvedValue(0n)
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
	});

	it(
		'starts the borrow form over: no delegate, no typed amounts, manual rate',
		async () => {
			const target = await mountPage('borrow');
			await pickDelegate(target);
			expect(target.textContent).toContain('Steady');
			expect(target.querySelectorAll('input[inputmode="decimal"]')).toHaveLength(2);

			params.collateral = 'wsteth';
			await settle();

			// Back to manual: deposit, borrow and rate fields, and no delegate
			const inputs = target.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]');
			expect(inputs).toHaveLength(3);
			expect(inputs[0]!.value).toBe('');
			expect(target.textContent).not.toContain('Steady');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'keeps the borrow form while the same branch is named another way',
		async () => {
			const target = await mountPage('borrow');
			setInput(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, '1.5');

			params.collateral = 'ETH';
			await settle();

			expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe(
				'1.5'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'starts the multiply form over: no delegate, and the leverage back at 2.0x',
		async () => {
			const target = await mountPage('multiply');
			const sliderValue = () => target.querySelector('.slider-value')?.textContent?.trim();
			const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;
			// Above what the wstETH branch allows (4.2x)
			setInput(slider, '5');
			await vi.waitFor(() => expect(sliderValue()).toBe('5.0x'));
			await pickDelegate(target);
			expect(target.textContent).toContain('Steady');

			params.collateral = 'wsteth';
			await settle();

			expect(target.textContent).not.toContain('Steady');
			expect(sliderValue()).toBe('2.0x');
		},
		MOUNT_TEST_TIMEOUT
	);
});
