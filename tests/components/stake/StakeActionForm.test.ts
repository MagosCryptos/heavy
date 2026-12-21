import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { landFlow } from '../../mocks/flowLanded.js';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * The stake and unstake form says why an amount can't be sent, rather than
 * disabling the button with no reason given.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

let cleanup: (() => void) | null = null;
let userStateError: Error | null;
let userState: {
	stakedLQTY: bigint;
	unallocatedLQTY: bigint;
	allocations: {
		initiative: string;
		voteLQTY: bigint;
		vetoLQTY: bigint;
		voteOffset: bigint;
		vetoOffset: bigint;
	}[];
};
let lqtyBalance: bigint;
let voteEffect: 'none' | 'reset' | 'recast' | 'unknown';
let unstakeVoteEffect: ReturnType<typeof vi.fn<(amount: bigint) => string>>;
let refreshUserState: ReturnType<typeof vi.fn>;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountForm(mode: 'stake' | 'unstake') {
	const { mount, unmount } = await import('svelte');
	const Form = (await import('../../../src/lib/components/stake/StakeActionForm.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, {
		target,
		props: { Inner: Form, props: { mode }, flowContext }
	});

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
		refreshUserState = vi.fn();
		userState = { stakedLQTY: 300n * WAD, unallocatedLQTY: 300n * WAD, allocations: [] };
		lqtyBalance = 1000n * WAD;
		// What the state object would say about the votes: its own tests decide it
		voteEffect = 'none';
		unstakeVoteEffect = vi.fn(() => voteEffect);

		vi.doMock('#lib/state/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				chainId: 1,
				connect: vi.fn(),
				onContextChange: () => () => {},
				lqtyBalance
			},
			governance: {
				refresh: vi.fn(),
				get userState() {
					return userState;
				},
				unstakeVoteEffect: (amount: bigint) => unstakeVoteEffect(amount),
				get userStateError() {
					return userStateError;
				},
				refreshUserState
			}
		}));

		flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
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

			expect(refreshUserState).toHaveBeenCalledTimes(1);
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

	// A confirmed stake or unstake moves LQTY between the wallet and the stake;
	// the stake is read again by the governance state object
	// (governance-state.test.ts), the wallet's LQTY by the wallet's
	// (tests/unit/state/account/walletBalances.test.ts)
	it.each(['stake', 'unstake'] as const)(
		'clears the amount once a %s is confirmed',
		async (mode) => {
			const target = await mountForm(mode);
			setAmount(target, '100');
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			target
				.querySelector('form')!
				.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

			const startFlow = vi.mocked(flowContext.start);
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			await landFlow(startFlow.mock.calls[0]);

			await vi.waitFor(() =>
				expect(target.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value).toBe('')
			);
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
	// startFlow builds the steps before the modal opens (the staking proxy
	// probe, the allowance), so a failure there has no transaction UI to show
	// it; and until it returns a second click would start a second flow
	describe.each(['stake', 'unstake'] as const)('starting a %s', (mode) => {
		const label = mode === 'stake' ? 'Stake LQTY' : 'Unstake LQTY';

		async function ready(startFlow: ReturnType<typeof vi.fn>) {
			flowContext = standInFlowContext(startFlow);
			const target = await mountForm(mode);
			setAmount(target, '10');
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			return target;
		}

		it(
			'says why it could not be prepared, and goes again',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				const startFlow = vi.fn().mockRejectedValueOnce(new Error('proxy probe failed'));
				const target = await ready(startFlow);

				submitButton(target).click();
				await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: proxy probe failed'
				);
				expect(submitButton(target).disabled).toBe(false);

				submitButton(target).click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'disables the button and says Processing while the flow starts',
			async () => {
				let release!: (started: boolean) => void;
				const startFlow = vi
					.fn()
					.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await ready(startFlow);

				submitButton(target).click();
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(true));
				expect(submitButton(target).textContent).toContain('Processing...');

				release(true);
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				expect(submitButton(target).textContent).toContain(label);
			},
			MOUNT_TEST_TIMEOUT
		);
	});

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

		// It read "101.00" over a field that refused 101
		it(
			'never shows more than there is, in the wallet or staked',
			async () => {
				lqtyBalance = 100_996n * 10n ** 15n;
				userState = {
					stakedLQTY: 50_996n * 10n ** 15n,
					unallocatedLQTY: 50_996n * 10n ** 15n,
					allocations: []
				};
				const target = await mountForm('stake');
				setAmount(target, '100');
				await vi.waitFor(() => expect(row(target, 'In Wallet', 'after')).toBe('0.99LQTY'));
				expect(row(target, 'In Wallet', 'before')).toBe('100.99LQTY');
				expect(row(target, 'Staked', 'before')).toBe('50.99LQTY');
				expect(row(target, 'Staked', 'after')).toBe('150.99LQTY');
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

	// Unstaking more than the unallocated LQTY resets the votes, and always
	// pays out the rewards accrued to the stake; the form only said that
	// voting power accrues over time, for both
	describe('what unstaking does besides moving the LQTY', () => {
		const note = (target: HTMLElement) => target.querySelector('.preview-note')?.textContent;

		async function unstake(amount: string) {
			const target = await mountForm('unstake');
			setAmount(target, amount);
			await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
			return target;
		}

		it(
			'pays out the rewards, and leaves the votes alone when the state object says none are touched',
			async () => {
				const target = await unstake('150');

				expect(note(target)).toContain('pays out the LUSD and ETH rewards');
				expect(note(target)).not.toContain('votes');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'asks the state object about the amount typed, not about a stake',
			async () => {
				await unstake('150');

				expect(unstakeVoteEffect).toHaveBeenLastCalledWith(150n * WAD);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says when the votes are reset',
			async () => {
				voteEffect = 'reset';
				const target = await unstake('300');

				expect(note(target)).toContain('It also resets all your votes.');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says when the votes are cast again on what is still open',
			async () => {
				voteEffect = 'recast';
				const target = await unstake('100');

				expect(note(target)).toContain('casts them again on the initiatives still open');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says what could happen while the initiatives’ states are unread',
			async () => {
				voteEffect = 'unknown';
				const target = await unstake('100');

				expect(note(target)).toContain('more than your unallocated LQTY');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'puts the same in the review before the wallet',
			async () => {
				voteEffect = 'reset';
				const target = await unstake('300');
				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

				const startFlow = vi.mocked(flowContext.start);
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
				expect(startFlow.mock.calls[0]![1]!.review).toEqual([
					{ label: 'Unstake', value: '300.0000 LQTY' },
					{ label: 'Staked after', value: '0.0000 LQTY' },
					{ label: 'Rewards', value: 'Accrued LUSD and ETH are paid out to you' },
					{ label: 'Votes', value: 'Reset' }
				]);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'asks for no review when staking',
			async () => {
				const target = await mountForm('stake');
				setAmount(target, '100');
				await vi.waitFor(() => expect(submitButton(target).disabled).toBe(false));
				target
					.querySelector('form')!
					.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

				const startFlow = vi.mocked(flowContext.start);
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
				expect(startFlow.mock.calls[0]![1]!.review).toBeUndefined();
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
