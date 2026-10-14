import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The stake and unstake form says why an amount can't be sent, rather than
 * disabling the button with no reason given.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;
let userStateError: Error | null;
let fetchUserState: ReturnType<typeof vi.fn>;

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
		userStateError = null;
		fetchUserState = vi.fn();

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				chainId: 1,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			governance: {
				refresh: vi.fn(),
				userState: { stakedLQTY: 300n * WAD },
				get userStateError() {
					return userStateError;
				},
				fetchUserState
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
		'says the stake couldn’t be loaded, and reads it again on Retry',
		async () => {
			userStateError = new Error('rpc down');
			const target = await mountForm('stake');

			expect(target.textContent).toContain('Couldn’t load your staked LQTY.');
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(fetchUserState).toHaveBeenCalledWith(ACCOUNT);
		},
		MOUNT_TEST_TIMEOUT
	);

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

	// A confirmed stake or unstake moves LQTY between the wallet and the stake
	it.each(['stake', 'unstake'] as const)(
		'clears the amount and reads the stake and the wallet again once a %s is confirmed',
		async (mode) => {
			const target = await mountForm(mode);
			setAmount(target, '100');
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

			const { txContext } = await import('#lib/transactions/index.js');
			const startFlow = vi.mocked(txContext.startFlow);
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			const { governance } = await import('#lib/stores/index.js');
			const web3 = await import('#lib/web3/index.js');
			const reads = vi.mocked(web3.readLqtyBalance).mock.calls.length;
			vi.mocked(governance.refresh).mockClear();
			startFlow.mock.calls[0]![2]!.onSuccess!();

			await vi.waitFor(() =>
				expect(vi.mocked(web3.readLqtyBalance).mock.calls.length).toBe(reads + 1)
			);
			expect(governance.refresh).toHaveBeenCalledWith(ACCOUNT);
			expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('');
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
	// "Currently Staked" sat above the field and "New Staked Balance" below
	// it, and the wallet's LQTY after the change wasn't shown
	describe('before → after', () => {
		function row(target: HTMLElement, label: string, part: 'before' | 'after') {
			const el = [...target.querySelectorAll('.value-update')].find(
				(r) => r.querySelector('.label')?.textContent?.trim() === label
			);
			return el?.querySelector(`.${part}`)?.textContent?.replace(/\s+/g, '');
		}

		it(
			'shows the stake and the wallet before and after staking',
			async () => {
				const target = await mountForm('stake');
				setAmount(target, '200');
				await vi.waitFor(() => expect(row(target, 'In Wallet', 'after')).toBe('800.00LQTY'));
				expect(row(target, 'In Wallet', 'before')).toBe('1,000.00LQTY');
				expect(row(target, 'Staked', 'before')).toBe('300.00LQTY');
				expect(row(target, 'Staked', 'after')).toBe('500.00LQTY');
				expect(target.textContent).not.toContain('Currently Staked');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'shows them before and after unstaking',
			async () => {
				const target = await mountForm('unstake');
				setAmount(target, '100');
				await vi.waitFor(() => expect(row(target, 'In Wallet', 'after')).toBe('1,100.00LQTY'));
				expect(row(target, 'Staked', 'after')).toBe('200.00LQTY');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
