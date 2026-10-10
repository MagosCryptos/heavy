import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The sBOLD page says why an amount can't be sent, rather than disabling
 * the button with no reason given.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/earn/sbold/+page.svelte')).default;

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

function setAmount(target: HTMLElement, value: string) {
	const input = target.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

function button(target: HTMLElement, text: string) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === text
	) as HTMLButtonElement;
}

describe('sBOLD page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				isSafe: false,
				chainId: 1,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			sbold: {
				fetchAll: vi.fn(),
				sboldBalance: 40n * WAD,
				boldValue: 44n * WAD,
				hasPosition: true,
				positionLoading: false,
				statsLoading: false,
				sboldRate: 1.1,
				apr: 5
			}
		}));

		vi.doMock('#lib/sbold/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/sbold/index.js')>()),
			isSboldEnabled: () => true,
			previewSboldDeposit: vi.fn().mockResolvedValue({
				sboldAmount: 0n,
				feeAmount: 0n,
				isFeeNegligible: true
			}),
			previewSboldRedeem: vi.fn().mockResolvedValue({ boldAmount: 0n })
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: vi.fn().mockResolvedValue(true), isOpen: false, flow: null }
		}));

		vi.doMock('#lib/web3/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3/index.js')>()),
			readBoldBalance: vi.fn().mockResolvedValue(100n * WAD)
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'says when a deposit is more than the wallet holds',
		async () => {
			const target = await mountPage();
			setAmount(target, '100.01');

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient BOLD balance'));
			expect(button(target, 'Deposit BOLD').disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when a redemption is more than the sBOLD held',
		async () => {
			const target = await mountPage();
			button(target, 'Redeem').click();
			await tick();
			setAmount(target, '41');
			await tick();

			expect(target.textContent).toContain('Insufficient sBOLD balance');
		},
		MOUNT_TEST_TIMEOUT
	);
});
