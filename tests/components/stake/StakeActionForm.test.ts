import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The stake and unstake form says why an amount can't be sent, rather than
 * disabling the button with no reason given.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountForm(mode: 'stake' | 'unstake') {
	const { mount, unmount } = await import('svelte');
	const Form = (await import('../../../src/lib/components/stake/StakeActionForm.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Form, { target, props: { mode } });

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

function submitButton(target: HTMLElement) {
	return target.querySelector('button[type="submit"]') as HTMLButtonElement;
}

describe('StakeActionForm', () => {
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
			governance: {
				refresh: vi.fn(),
				userState: { stakedLQTY: 300n * WAD },
				userStateError: null
			}
		}));

		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow: vi.fn().mockResolvedValue(true), isOpen: false, flow: null }
		}));

		vi.doMock('#lib/web3/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3/index.js')>()),
			readLqtyBalance: vi.fn().mockResolvedValue(1000n * WAD)
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'says when a stake is more than the wallet holds',
		async () => {
			const target = await mountForm('stake');
			setAmount(target, '1000.5');

			await vi.waitFor(() => expect(target.textContent).toContain('Insufficient LQTY balance'));
			expect(submitButton(target).disabled).toBe(true);

			setAmount(target, '1000');
			await tick();
			expect(target.textContent).not.toContain('Insufficient LQTY balance');
			expect(submitButton(target).disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when an unstake is more than the stake',
		async () => {
			const target = await mountForm('unstake');
			setAmount(target, '301');
			await tick();

			expect(target.textContent).toContain('More than your stake');
			expect(submitButton(target).disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);
});
