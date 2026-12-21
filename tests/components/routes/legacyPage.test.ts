import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';
import type { LegacyPositions } from '#lib/internals/legacy/positions.js';
import {
	legacyCloseBlocker,
	legacyLastLoanWarning,
	type LegacyTrove
} from '#lib/internals/protocol/rules.js';
import type { StateMock } from '../../mocks/stateMock.js';

/**
 * /legacy: the account's positions on Liquity V2-Legacy. It read nothing
 * and said so.
 */

const ACCOUNT = '0x57622d4c4be22ab9ad3Da104dc281d738e6F5b6a' as const;
const WAD = 10n ** 18n;

let wallet: ReturnType<typeof createReactiveWallet>;
let legacy: {
	positions: LegacyPositions | null;
	hasAny: boolean;
	loading: boolean;
	reading: boolean;
	error: Error | null;
	refresh: ReturnType<typeof vi.fn>;
	closeBlocker: (trove: LegacyTrove) => string | null;
	lastLoanWarning: (trove: LegacyTrove) => string | null;
};
let enabled: boolean;
let startFlow: ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>;
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Page = (await import('../../../src/routes/legacy/+page.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, {
		target,
		props: {
			Inner: Page,
			flowContext: standInFlowContext((...args: unknown[]) => startFlow(...args))
		}
	});
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

function trove(extra: Partial<LegacyTrove>): LegacyTrove {
	return {
		branchId: 0,
		troveId: 1n,
		debt: 0n,
		coll: WAD,
		status: 1,
		shutDown: false,
		leftOnBranch: 3n,
		close: { kind: 'borrowerOperations' },
		...extra
	};
}

function positions(extra: Partial<LegacyPositions> = {}): LegacyPositions {
	return {
		branches: [],
		troves: [],
		spDeposits: [],
		stake: { staked: 0n, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
		boldBalance: 0n,
		...extra
	};
}

beforeEach(async () => {
	vi.resetModules();
	const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
	wallet = createReactiveWallet(ACCOUNT);
	legacy = {
		positions: null,
		hasAny: false,
		loading: false,
		reading: false,
		error: null,
		refresh: vi.fn(),
		// The state object's own answers, from the rules: the page shows what it is given
		closeBlocker: (trove) => legacyCloseBlocker(trove, legacy.positions?.boldBalance ?? 0n),
		lastLoanWarning: legacyLastLoanWarning
	};
	enabled = true;
	startFlow = vi.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(true);
	vi.doMock('#lib/state/index.js', () => ({ wallet, legacy }) satisfies StateMock);
	vi.doMock('#lib/internals/web3/env.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/internals/web3/env.js')>()),
		isLegacyCheckEnabled: () => enabled
	}));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('legacy page', () => {
	// The legacy ETH pool holds WETH and pays its gains in it, as today's does
	it(
		'names the gains of the ETH pool WETH, and those of another pool its own token',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				spDeposits: [
					{ branchId: 0, deposit: WAD, collGain: WAD / 100n, yieldGain: 0n },
					{ branchId: 1, deposit: WAD, collGain: WAD / 100n, yieldGain: 0n }
				]
			});
			const target = await mountPage();

			expect(text(target)).toContain('0.0100 WETH');
			expect(text(target)).toContain('0.0100 wstETH');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"lists the account's legacy loans, deposits and stake",
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				troves: [
					trove({ branchId: 0, troveId: 0x65e4n, coll: (7n * WAD) / 10n, status: 4 }),
					trove({ branchId: 2, troveId: 0x2d4an, debt: 1746n * WAD, close: { kind: 'lastTrove' } })
				],
				spDeposits: [{ branchId: 1, deposit: 3648n * WAD, collGain: WAD / 100n, yieldGain: 0n }],
				stake: { staked: 150n * WAD, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
				boldBalance: 12n * WAD
			});
			const target = await mountPage();

			// Not that all of it can be withdrawn at any time: one of the loans can't be closed
			expect(text(target)).toContain(
				"You have positions on Liquity V2-Legacy. They aren't part of Liquity V2. You can close the loans and withdraw the deposits and stakes from here."
			);
			const [eth, reth] = [...target.querySelectorAll('.row.loan')];
			expect(text(eth!)).toContain('ETH');
			expect(text(eth!)).toContain('Redeemed below minimum');
			expect(text(eth!)).toContain('0.7000 ETH');
			expect(text(reth!)).toContain('1,746.0000 Legacy BOLD');
			expect(text(reth!)).toContain(
				"This is the last loan on the legacy rETH branch, and the legacy protocol never closes a branch's last loan."
			);
			expect(text(target)).toContain('Your legacy BOLD: 12.0000 Legacy BOLD');
			expect(text(target)).toContain('wstETH pool');
			expect(text(target)).toContain('3,648.0000 Legacy BOLD');
			expect(text(target)).toContain('150.0000 LQTY');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The legacy ETH branch holds two, of two accounts: once one of them closed,
	// the other's owner read that theirs can't be, for good
	it(
		'says of the two loans left on a branch that the second can’t be closed after the first',
		async () => {
			const warning =
				'Only two loans are left on the legacy ETH branch. Once either is closed, the other can’t be: the legacy protocol never closes a branch’s last loan.';
			legacy.hasAny = true;
			legacy.positions = positions({
				troves: [
					trove({ troveId: 1n, leftOnBranch: 2n }),
					trove({ troveId: 2n, leftOnBranch: 3n }),
					trove({ troveId: 3n, leftOnBranch: 1n, close: { kind: 'lastTrove' } })
				]
			});
			const target = await mountPage();

			const [two, three, one] = [...target.querySelectorAll('.row.loan')];
			expect(text(two!)).toContain(warning);
			expect(text(three!)).not.toContain('Only two loans are left');
			expect(text(one!)).not.toContain('Only two loans are left');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'refuses to close a loan opened through a contract it doesn’t know',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				troves: [
					trove({
						close: { kind: 'unknownManager', manager: '0x9999999999999999999999999999999999999999' }
					})
				]
			});
			const target = await mountPage();

			expect(text(target.querySelector('.row.loan')!)).toContain(
				'This loan was opened through a contract this app doesn’t know, so it can’t close it.'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when the account has none, without claiming V1',
		async () => {
			legacy.positions = positions();
			const target = await mountPage();

			expect(text(target)).toContain("You don't have any positions on Liquity V2-Legacy.");
			expect(text(target)).toContain('No open loans.');
			expect(text(target)).not.toContain('V1');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"says when the read failed, and doesn't claim there are none",
		async () => {
			legacy.error = new Error('429');
			const target = await mountPage();

			expect(text(target)).toContain("Couldn't read your legacy positions");
			expect(text(target)).not.toContain("You don't have any");
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			expect(legacy.refresh).toHaveBeenCalledTimes(1);
			cleanup?.();

			legacy.reading = true;
			expect(text(await mountPage())).toContain('Retrying…');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'asks for a wallet',
		async () => {
			wallet.address = undefined;
			const target = await mountPage();

			expect(text(target)).toContain(
				'Connect a wallet to check it for Liquity V2-Legacy positions.'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says so when this deployment turned the check off',
		async () => {
			enabled = false;
			const target = await mountPage();

			expect(text(target)).toContain(
				"This deployment doesn't check for Liquity V2-Legacy positions."
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'closes a loan that can close, and not one that can’t',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				troves: [
					trove({ branchId: 1, troveId: 0x65e4n }),
					trove({ branchId: 2, troveId: 0x2d4an, debt: 1746n * WAD, close: { kind: 'lastTrove' } })
				]
			});
			const target = await mountPage();
			const [wsteth, reth] = [...target.querySelectorAll<HTMLElement>('.row.loan')];
			const closeOf = (row: HTMLElement) => row.querySelector<HTMLButtonElement>('button')!;

			expect(closeOf(reth!).disabled).toBe(true);
			closeOf(wsteth!).click();

			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			// The request says which recipe is its: the page names none
			expect(startFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'legacyCloseTrove',
				account: ACCOUNT,
				branchId: 1,
				troveId: '0x65e4'
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'withdraws every deposit, and unstakes unless votes sit on an unknown initiative',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				spDeposits: [
					{ branchId: 1, deposit: WAD, collGain: 0n, yieldGain: 0n },
					{ branchId: 2, deposit: WAD, collGain: 0n, yieldGain: 0n }
				],
				stake: { staked: WAD, allocated: WAD, votedInitiatives: [], allocationsKnown: false }
			});
			const target = await mountPage();
			const button = (label: string) =>
				[...target.querySelectorAll<HTMLButtonElement>('button')].find(
					(b) => b.textContent?.trim() === label
				)!;

			expect(button('Unstake all').disabled).toBe(true);
			expect(text(target)).toContain(
				'Some of this stake votes on an initiative this app doesn’t know, so it can’t reset the votes to unstake it.'
			);
			button('Withdraw all').click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'legacyEarnWithdraw',
				account: ACCOUNT,
				branchIds: [1, 2]
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says why a flow didn’t start',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				stake: { staked: WAD, allocated: 0n, votedInitiatives: [], allocationsKnown: true }
			});
			const { FlowRefusal } = await import('#lib/internals/recipes/startError.js');
			startFlow.mockRejectedValue(new FlowRefusal('There is no legacy LQTY left to unstake.'));
			const target = await mountPage();

			[...target.querySelectorAll<HTMLButtonElement>('button')]
				.find((b) => b.textContent?.trim() === 'Unstake all')!
				.click();

			await vi.waitFor(() => expect(text(target)).toContain('Transaction not started'));
			expect(text(target)).toContain('There is no legacy LQTY left to unstake.');
		},
		MOUNT_TEST_TIMEOUT
	);
	// Until startFlow returns, a second click would start a second flow
	it(
		'labels the action being prepared and holds the others',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				spDeposits: [{ branchId: 1, deposit: WAD, collGain: 0n, yieldGain: 0n }],
				stake: { staked: WAD, allocated: 0n, votedInitiatives: [], allocationsKnown: true }
			});
			let release!: (started: boolean) => void;
			startFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
			const target = await mountPage();
			const button = (label: string) =>
				[...target.querySelectorAll<HTMLButtonElement>('button')].find(
					(b) => b.textContent?.trim() === label
				);

			button('Withdraw all')!.click();
			await vi.waitFor(() => expect(button('Preparing…')?.disabled).toBe(true));
			expect(button('Unstake all')!.disabled).toBe(true);

			release(true);
			await vi.waitFor(() => expect(button('Withdraw all')?.disabled).toBe(false));
			expect(button('Unstake all')!.disabled).toBe(false);
		},
		MOUNT_TEST_TIMEOUT
	);
	// The alert is about the account whose action it was
	it(
		'forgets a flow that didn’t start when another account connects',
		async () => {
			legacy.hasAny = true;
			legacy.positions = positions({
				stake: { staked: WAD, allocated: 0n, votedInitiatives: [], allocationsKnown: true }
			});
			startFlow.mockRejectedValue(new Error('RPC unavailable'));
			const { flushSync } = await import('svelte');
			const target = await mountPage();
			[...target.querySelectorAll<HTMLButtonElement>('button')]
				.find((b) => b.textContent?.trim() === 'Unstake all')!
				.click();
			await vi.waitFor(() => expect(text(target)).toContain('Transaction not started'));

			wallet.address = '0x3333333333333333333333333333333333333333';
			flushSync();

			await vi.waitFor(() => expect(text(target)).not.toContain('Transaction not started'));
		},
		MOUNT_TEST_TIMEOUT
	);
});
