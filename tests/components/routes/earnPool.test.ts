import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { EarnPosition } from '#lib/types/index.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * The stability-pool page: deposit, withdraw, claim and compound. Each picks
 * the StabilityPool entrypoint and its arguments from the user's position,
 * and a wrong pick reverts or strands the collateral gain.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;
const BOLD_BALANCE = 10_000n * WAD;

let mockStartFlow: ReturnType<typeof vi.fn>;
let mockRefreshDeposits: ReturnType<typeof vi.fn>;
let mockGoto: ReturnType<typeof vi.fn>;
let poolParam: string;
let earnPositions: EarnPosition[];
let earnError: Error | null;
// What the pools state object says a change leaves (its arithmetic is in pools-state.test.ts)
let mockPreviewChange: ReturnType<typeof vi.fn>;
let spotApr: number | null;
let averageApr: number | null;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole form tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount } = await import('svelte');
	const Page = (await import('../../../src/routes/earn/[pool]/+page.svelte')).default;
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

function button(target: HTMLElement, text: string) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === text
	) as HTMLButtonElement;
}

function depositButton(target: HTMLElement) {
	return button(target, 'Deposit BOLD');
}

async function openTab(target: HTMLElement, label: string) {
	button(target, label).click();
	await tick();
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.resetModules();

	mockStartFlow = vi.fn().mockResolvedValue(true);
	mockRefreshDeposits = vi.fn();
	mockGoto = vi.fn();
	poolParam = 'eth';
	spotApr = null;
	averageApr = null;
	earnPositions = [];
	earnError = null;
	mockPreviewChange = vi.fn().mockReturnValue({
		share: WAD / 100n,
		newDeposit: 1503n * WAD,
		newShare: (15n * WAD) / 1000n
	});

	vi.doMock('$app/state', () => ({
		page: { params: { pool: poolParam }, url: new URL(`http://localhost/earn/${poolParam}`) }
	}));
	vi.doMock('$app/navigation', () => ({ goto: mockGoto }));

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
					boldBalance: BOLD_BALANCE
				},
				positions: {
					get earnPositions() {
						return earnPositions;
					},
					get earnError() {
						return earnError;
					},
					refresh: mockRefreshDeposits
				},
				liquityStats: { getSpApy: () => spotApr, getSpApy7d: () => averageApr },
				pools: { previewChange: mockPreviewChange }
			}) satisfies StateMock
	);
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('earn pool page: deposit amount', () => {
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
			expect(cards).toEqual([
				'Your Deposit —',
				'Earned Rewards —',
				'Pool APR — Right now · 7d avg —'
			]);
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

			expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
				recipeId: 'earnDeposit',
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
			expect(mockRefreshDeposits).not.toHaveBeenCalled();

			// Retry succeeds: the context runs the callback the page passed
			await landFlow(mockStartFlow.mock.calls[0]);
			await tick();

			expect(depositInput(target).value).toBe('');
		},
		MOUNT_TEST_TIMEOUT
	);
});

function position(overrides: Partial<EarnPosition> = {}): EarnPosition {
	return {
		branchId: 0,
		symbol: 'ETH',
		deposit: 1000n * WAD + 123n,
		initialDeposit: 1200n * WAD,
		collGain: WAD / 2n,
		yieldGain: 3n * WAD,
		...overrides
	};
}

describe('earn pool page: the position', () => {
	// They were floats, which lose the wei and the every-digit hover
	it(
		'shows the deposit and the gains exactly, every digit on hover',
		async () => {
			earnPositions = [position()];
			const target = await mountPage();
			await settle();

			const hover = (label: string) =>
				[...target.querySelectorAll('.stat-card')]
					.find((card) => card.querySelector('.label')?.textContent?.trim() === label)
					?.querySelector('.amount')
					?.getAttribute('title');
			expect(hover('Your Deposit')).toBe('1,000.000000000000000123');
			expect(hover('Earned Rewards')).toBe('0.5');
		},
		MOUNT_TEST_TIMEOUT
	);
});

// The list says a week's average, this page the rate at the moment, which can be
// a third of it (7.2% and 2.2% for wstETH), and called it the pool's APR
describe('earn pool page: the APR', () => {
	async function aprCard() {
		const target = await mountPage();
		await settle();
		const card = [...target.querySelectorAll('.stat-card')].find(
			(el) => el.querySelector('.label')?.textContent?.trim() === 'Pool APR'
		);
		return card?.textContent?.replace(/\s+/g, ' ').trim();
	}

	it(
		'says which figure is the rate now, and gives the average the list shows',
		async () => {
			spotApr = 2.2;
			averageApr = 7.2;
			expect(await aprCard()).toBe('Pool APR 2.2 % Right now · 7d avg 7.2%');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows — for a figure there is none of',
		async () => {
			spotApr = 2.2;
			expect(await aprCard()).toBe('Pool APR 2.2 % Right now · 7d avg —');
			cleanup?.();

			spotApr = null;
			averageApr = 7.2;
			expect(await aprCard()).toBe('Pool APR — Right now · 7d avg 7.2%');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('earn pool page: withdraw', () => {
	function setWithdraw(target: HTMLElement, value: string) {
		setDeposit(target, value); // the open tab's amount field
	}

	function claimCheckbox(target: HTMLElement) {
		return target.querySelector('input[type="checkbox"]') as HTMLInputElement;
	}

	it(
		'withdraws part of the deposit without the rewards when unticked',
		async () => {
			earnPositions = [position()];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Withdraw');

			setWithdraw(target, '250');
			claimCheckbox(target).click();
			await tick();
			button(target, 'Withdraw BOLD').click();
			await settle();

			expect(mockStartFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'earnWithdraw',
				account: ACCOUNT,
				branchId: 0,
				amount: 250n * WAD,
				claimRewards: false
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// withdrawFromSP(all, false) stashes the collateral gain where only
	// claimAllCollGains can reach it
	it(
		'claims the rewards on a full withdrawal even when unticked',
		async () => {
			earnPositions = [position()];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Withdraw');

			claimCheckbox(target).click();
			await tick();
			setWithdraw(target, '1000.000000000000000123');
			await tick();

			expect(claimCheckbox(target).checked).toBe(true);
			expect(claimCheckbox(target).disabled).toBe(true);
			button(target, 'Withdraw BOLD').click();
			await settle();

			expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({
				amount: 1000n * WAD + 123n,
				claimRewards: true
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'fills in the whole deposit on Max, to the wei, and takes it',
		async () => {
			earnPositions = [position()];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Withdraw');

			button(target, 'Max').click();
			await tick();

			expect(depositInput(target).value).toBe('1000.000000000000000123');
			expect(button(target, 'Withdraw BOLD').disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'refuses a withdrawal one wei above the deposit',
		async () => {
			earnPositions = [position()];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Withdraw');

			setWithdraw(target, '1000.000000000000000124');
			await tick();

			expect(button(target, 'Withdraw BOLD').disabled).toBe(true);
			expect(target.textContent).toContain('More than your deposit');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('earn pool page: claim and compound', () => {
	// No position read means not loaded or not readable: the Claim and Compound
	// tabs showed "0.00" and the top cards showed "—"
	it(
		'shows "—" on the Claim and Compound tabs while the position is unread',
		async () => {
			earnPositions = [];
			const target = await mountPage();
			await settle();

			await openTab(target, 'Claim');
			expect(target.querySelector('.claim-info')?.textContent).toContain('—');
			expect(target.querySelector('.claim-info')?.textContent).not.toMatch(/0\.00/);

			await openTab(target, 'Compound');
			expect(target.querySelector('.compound-info')?.textContent).toContain('—');
			expect(target.querySelector('.compound-info')?.textContent).not.toMatch(/0\.00/);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows the amounts on those tabs once the position is read',
		async () => {
			earnPositions = [position({ yieldGain: 5n * WAD })];
			const target = await mountPage();
			await settle();

			await openTab(target, 'Claim');
			expect(target.querySelector('.claim-info')?.textContent).not.toContain('—');
			expect(target.querySelector('.claim-info')?.textContent).toContain('5.00');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says the deposits couldn’t be loaded, and reads them again on Retry',
		async () => {
			earnError = new Error('rpc down');
			const target = await mountPage();
			await settle();

			expect(target.textContent).toContain('Couldn’t load your stability pool deposits');
			const reads = mockRefreshDeposits.mock.calls.length;
			button(target, 'Retry').click();

			expect(mockRefreshDeposits.mock.calls.length).toBe(reads + 1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'claims through withdrawFromSP while a deposit is recorded',
		async () => {
			// Compounded to nothing by liquidations, but still recorded
			earnPositions = [position({ deposit: 0n })];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Claim');

			button(target, 'Claim Rewards').click();
			await settle();

			expect(mockStartFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'earnClaim',
				account: ACCOUNT,
				branchId: 0
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'claims stashed collateral through claimAllCollGains after a full exit',
		async () => {
			earnPositions = [position({ deposit: 0n, initialDeposit: 0n, yieldGain: 0n })];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Claim');

			button(target, 'Claim Rewards').click();
			await settle();

			expect(mockStartFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'earnClaimColl',
				account: ACCOUNT,
				branchId: 0
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'offers no claim with nothing earned, and no compound without BOLD yield',
		async () => {
			earnPositions = [position({ collGain: WAD, yieldGain: 0n })];
			const target = await mountPage();
			await settle();

			await openTab(target, 'Compound');
			expect(button(target, 'Compound Rewards').disabled).toBe(true);

			earnPositions = [position({ collGain: 0n, yieldGain: 0n })];
			cleanup?.();
			const empty = await mountPage();
			await settle();
			await openTab(empty, 'Claim');
			expect(button(empty, 'Claim Rewards').disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'compounds the yield on the branch of the page',
		async () => {
			poolParam = 'reth';
			earnPositions = [position({ branchId: 2, symbol: 'RETH' })];
			const target = await mountPage();
			await settle();
			await openTab(target, 'Compound');

			button(target, 'Compound Rewards').click();
			await settle();

			expect(mockStartFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'earnCompound',
				account: ACCOUNT,
				branchId: 2
			});
		},
		MOUNT_TEST_TIMEOUT
	);
});

// Every case above but the last is the ETH pool's, with one position: a page
// that showed the first one, or sent to branch 0 whatever its pool, passed them
describe('earn pool page: another pool, for an account with a deposit in each', () => {
	beforeEach(() => {
		poolParam = 'reth';
		// One for each branch, as they are read
		earnPositions = [
			position({ branchId: 0, symbol: 'ETH', deposit: 111n * WAD }),
			position({ branchId: 1, symbol: 'WSTETH', deposit: 222n * WAD }),
			position({ branchId: 2, symbol: 'RETH', deposit: 333n * WAD })
		];
	});

	it(
		'shows the deposit in this pool',
		async () => {
			const target = await mountPage();
			await settle();

			expect(target.querySelector('.pool-stats')!.textContent).toContain('333.0000');
		},
		MOUNT_TEST_TIMEOUT
	);

	it.each([
		['earnDeposit', 'Deposit', 'Deposit BOLD'],
		['earnWithdraw', 'Withdraw', 'Withdraw BOLD'],
		['earnClaim', 'Claim', 'Claim Rewards'],
		['earnClaimColl', 'Claim', 'Claim Rewards']
	])(
		'sends %s to this pool',
		async (recipeId, tab, action) => {
			// Collateral left behind by an earlier withdrawal of everything
			if (recipeId === 'earnClaimColl') {
				earnPositions[2] = position({
					branchId: 2,
					symbol: 'RETH',
					deposit: 0n,
					initialDeposit: 0n
				});
			}
			const target = await mountPage();
			await settle();
			await openTab(target, tab);
			if (tab !== 'Claim') setDeposit(target, '10');
			await tick();

			button(target, action).click();
			await settle();

			expect(mockStartFlow.mock.calls[0]![0]).toMatchObject({ recipeId, branchId: 2 });
		},
		MOUNT_TEST_TIMEOUT
	);
});

// startFlow builds the steps before the modal opens, so a failure there has no
// transaction UI to show it; and until it returns a second click would start a
// second flow. One flag and one alert serve the four actions.
describe('earn pool page: starting a flow', () => {
	const actions = [
		{
			name: 'deposit',
			label: 'Deposit BOLD',
			prepare: async (target: HTMLElement) => {
				setDeposit(target, '100');
				await tick();
			}
		},
		{
			name: 'withdraw',
			label: 'Withdraw BOLD',
			prepare: async (target: HTMLElement) => {
				await openTab(target, 'Withdraw');
				setDeposit(target, '250');
				await tick();
			}
		},
		{
			name: 'claim',
			label: 'Claim Rewards',
			prepare: async (target: HTMLElement) => {
				await openTab(target, 'Claim');
			}
		},
		{
			name: 'compound',
			label: 'Compound Rewards',
			prepare: async (target: HTMLElement) => {
				await openTab(target, 'Compound');
			}
		}
	];

	// Claiming and withdrawing need a position, which is read as the page mounts
	async function start(action: (typeof actions)[number]) {
		earnPositions = action.name === 'deposit' ? [] : [position()];
		const target = await mountPage();
		await settle();
		await action.prepare(target);
		return target;
	}

	it.each(actions)(
		'says why the $name could not be prepared, and goes again',
		async (action) => {
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
			mockStartFlow.mockRejectedValueOnce(new Error('allowance read failed'));
			const target = await start(action);

			button(target, action.label).click();
			await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
			expect(target.textContent).toContain(
				'Could not prepare the transaction: allowance read failed'
			);
			expect(button(target, action.label).disabled).toBe(false);

			button(target, action.label).click();
			await vi.waitFor(() => expect(mockStartFlow).toHaveBeenCalledTimes(2));
			await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
			logged.mockRestore();
		},
		MOUNT_TEST_TIMEOUT
	);

	it.each(actions)(
		'disables the $name button and says Processing while the flow starts',
		async (action) => {
			let release!: (started: boolean) => void;
			mockStartFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
			const target = await start(action);

			button(target, action.label).click();
			await vi.waitFor(() => expect(button(target, 'Processing...')?.disabled).toBe(true));

			release(true);
			await vi.waitFor(() => expect(button(target, action.label)?.disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);
});

// The ETH pool holds WETH, a token, and pays its gains in it: the page said ETH
describe('earn pool page: what the pool pays in', () => {
	const said = (target: HTMLElement) => target.textContent?.replace(/\s+/g, ' ') ?? '';
	const earned = (target: HTMLElement) =>
		[...target.querySelectorAll('.stat-card')]
			.find((card) => card.querySelector('.label')?.textContent?.trim() === 'Earned Rewards')
			?.textContent?.replace(/\s+/g, ' ');

	it(
		'is WETH on the ETH pool, with a line that says what WETH is',
		async () => {
			earnPositions = [position()];
			const target = await mountPage();
			await settle();

			expect(said(target)).toContain('Deposit BOLD to earn WETH from liquidations');
			expect(said(target)).toContain('WETH is wrapped ether');
			expect(earned(target)).toContain('WETH');
			await openTab(target, 'Withdraw');
			expect(said(target)).toContain('Also claim WETH rewards');
			await openTab(target, 'Compound');
			expect(said(target)).toContain('Your WETH gains stay in the pool');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'is the branch’s own token on another pool, with no word of WETH',
		async () => {
			poolParam = 'reth';
			earnPositions = [position({ branchId: 2, symbol: 'RETH' })];
			const target = await mountPage();
			await settle();

			expect(said(target)).toContain('Deposit BOLD to earn RETH from liquidations');
			expect(earned(target)).toContain('RETH');
			await openTab(target, 'Withdraw');
			expect(said(target)).toContain('Also claim RETH rewards');
			expect(said(target)).not.toContain('WETH');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('earn pool page: unknown pool', () => {
	// Branch 0 was the fallback, so a mistyped link would show the ETH pool
	// under another name
	it(
		'goes back to the pool list',
		async () => {
			poolParam = 'doge';
			await mountPage();
			await settle();

			expect(mockGoto).toHaveBeenCalledWith('/earn/', { replace: true });
		},
		MOUNT_TEST_TIMEOUT
	);
});

// There was no preview: what a deposit or withdrawal did to the position and
// its share of the pool was left to work out
describe('earn pool page: before → after', () => {
	function row(target: HTMLElement, label: string, part: 'before' | 'after') {
		const el = [...target.querySelectorAll('.value-update')].find(
			(r) => r.querySelector('.label')?.textContent?.trim() === label
		);
		return el?.querySelector(`.${part}`)?.textContent?.replace(/\s+/g, '');
	}

	it(
		'shows what the pools state object says a deposit leaves, for the amount typed',
		async () => {
			earnPositions = [position({ deposit: 1000n * WAD })];
			const target = await mountPage();
			setDeposit(target, '500');

			await vi.waitFor(() => expect(row(target, 'Your Deposit', 'after')).toBe('1,503.00BOLD'));
			expect(row(target, 'Your Deposit', 'before')).toBe('1,000.00BOLD');
			expect(row(target, 'Pool Share', 'before')).toBe('1.00%');
			expect(row(target, 'Pool Share', 'after')).toBe('1.50%');
			expect(mockPreviewChange).toHaveBeenLastCalledWith('ETH', earnPositions[0], {
				kind: 'deposit',
				amount: 500n * WAD
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// The withdrawal field refuses more than the deposit
	it(
		'never shows a larger deposit than there is, here or in the list’s card',
		async () => {
			earnPositions = [position({ deposit: 99_999_996n * 10n ** 13n })];
			const target = await mountPage();
			setDeposit(target, '500');

			await vi.waitFor(() => expect(row(target, 'Your Deposit', 'before')).toBe('999.99BOLD'));
			const card = [...target.querySelectorAll('.stat-card')].find(
				(el) => el.querySelector('.label')?.textContent?.trim() === 'Your Deposit'
			);
			expect(card?.textContent?.replace(/\s+/g, ' ')).toContain('999.9999 BOLD');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'asks for a withdrawal that claims by default, and one that keeps the yield when unticked',
		async () => {
			earnPositions = [position({ deposit: 1000n * WAD })];
			const target = await mountPage();
			await openTab(target, 'Withdraw');
			setDeposit(target, '400');

			await vi.waitFor(() =>
				expect(mockPreviewChange).toHaveBeenLastCalledWith('ETH', earnPositions[0], {
					kind: 'withdraw',
					amount: 400n * WAD,
					claim: true
				})
			);

			(target.querySelector('input[type="checkbox"]') as HTMLInputElement).click();
			await vi.waitFor(() =>
				expect(mockPreviewChange).toHaveBeenLastCalledWith('ETH', earnPositions[0], {
					kind: 'withdraw',
					amount: 400n * WAD,
					claim: false
				})
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows no preview while the pool is unknown',
		async () => {
			mockPreviewChange.mockReturnValue(null);
			earnPositions = [position({ deposit: 1000n * WAD })];
			const target = await mountPage();
			setDeposit(target, '500');
			await settle();

			expect(row(target, 'Your Deposit', 'after')).toBe('—');
			expect(row(target, 'Pool Share', 'after')).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);
});
