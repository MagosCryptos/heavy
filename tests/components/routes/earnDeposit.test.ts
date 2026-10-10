import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The stability-pool deposit form. "1abc" used to pass its parseFloat > 0
 * check and its balance check (which read malformed text as 0n), and then
 * parseEther threw at submit.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const BOLD_BALANCE = 10_000n * 10n ** 18n;

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockFetchEarnPositions: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/earn/[pool]/+page.svelte')).default;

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

async function settle() {
	for (let i = 0; i < 5; i++) await tick();
}

function setDeposit(target: HTMLElement, value: string) {
	const input = target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

function depositInput(target: HTMLElement) {
	return target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
}

function depositButton(target: HTMLElement) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === 'Deposit BOLD'
	) as HTMLButtonElement;
}

describe('earn pool page: deposit amount', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockStartFlow = vi.fn().mockResolvedValue(true);
		mockFetchEarnPositions = vi.fn();

		vi.doMock('$app/state', () => ({
			page: { params: { pool: 'eth' }, url: new URL('http://localhost/earn/eth') }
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
			positions: { earnPositions: [], fetchEarnPositions: mockFetchEarnPositions },
			liquityStats: { fetchStats: vi.fn(), getSpApy: () => null }
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: mockStartFlow, isOpen: false, flow: null },
			getEarnDepositFlowDefinition: vi.fn(() => ({
				title: 'Deposit',
				getSteps: vi.fn(),
				getSuccessMessage: () => 'ok'
			}))
		}));

		vi.doMock('#lib/web3/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3/index.js')>()),
			readBoldBalance: vi.fn().mockResolvedValue(BOLD_BALANCE)
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// With no stats figure the APR showed "0.0%", and with no position read
	// the deposit and rewards showed zero
	it(
		'shows an unknown APR, deposit and rewards as "—", not zero',
		async () => {
			const target = await mountPage();
			await settle();

			const cards = [...target.querySelectorAll('.stat-card')].map((card) =>
				card.textContent?.replace(/\s+/g, ' ').trim()
			);
			expect(cards).toEqual(['Your Deposit —', 'Earned Rewards —', 'Pool APR —']);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'refuses text that is not a number instead of failing at submit',
		async () => {
			const target = await mountPage();
			await settle();

			setDeposit(target, '1abc');
			await tick();

			expect(target.textContent).toContain('Enter a number');
			expect(depositButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'deposits exactly the amount typed, with a comma decimal',
		async () => {
			const target = await mountPage();
			await settle();

			setDeposit(target, '2500,75');
			await tick();

			expect(depositButton(target).disabled).toBe(false);
			depositButton(target).click();
			await settle();

			expect(mockStartFlow.mock.calls[0][0]).toMatchObject({
				flowId: 'earnDeposit',
				branchId: 0,
				amount: 250075n * 10n ** 16n
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// The button disabled itself with no reason given
	it(
		'says when the deposit is more than the wallet holds',
		async () => {
			const target = await mountPage();
			await settle();

			setDeposit(target, '10000.01');
			await tick();

			expect(target.textContent).toContain('Insufficient BOLD balance');
			expect(depositButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The page cleared the field after any flow, failed ones included (backlog
	// 1.1), and refreshed nothing after one that succeeded through Retry
	it(
		'keeps the amount when the flow fails, and clears it once the flow succeeds',
		async () => {
			// A failed first run: startFlow resolves false and the success
			// callback has not run; Retry may still complete it later
			mockStartFlow.mockResolvedValue(false);
			const target = await mountPage();
			await settle();

			setDeposit(target, '100');
			await tick();
			depositButton(target).click();
			await settle();

			expect(depositInput(target).value).toBe('100');
			expect(mockFetchEarnPositions).toHaveBeenCalledTimes(1); // the mount's

			// Retry succeeds: the context runs the callback the page passed
			const [, , options] = mockStartFlow.mock.calls[0]!;
			options.onSuccess();
			await tick();

			expect(depositInput(target).value).toBe('');
			expect(mockFetchEarnPositions).toHaveBeenCalledTimes(2);
		},
		MOUNT_TEST_TIMEOUT
	);
});
