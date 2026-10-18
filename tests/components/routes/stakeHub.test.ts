import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { StoresMock } from '../../mocks/storesMock.js';

/**
 * The /stake hub's Voting Power card. It showed the raw voting power, which
 * is LQTY·seconds over 1e18: a number in the billions that meant nothing.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

let share: number | null;
let userState: { stakedLQTY: bigint } | null;
let userStateError: Error | null;
let fetchUserState: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Page = (await import('../../../src/routes/stake/+page.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Page, { target, props: {} });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

function votingPowerCard(target: HTMLElement) {
	const card = [...target.querySelectorAll('.stat-card')].find(
		(el) => el.querySelector('.stat-label')?.textContent?.trim() === 'Voting Power'
	);
	return card?.querySelector('.voting-power')?.textContent?.replace(/\s+/g, '');
}

describe('/stake voting power', () => {
	beforeEach(() => {
		vi.resetModules();
		share = 0.025;
		userState = { stakedLQTY: 100n * 10n ** 18n };
		userStateError = null;
		fetchUserState = vi.fn();
		vi.doMock(
			'#lib/stores/index.js',
			() =>
				({
					wallet: { address: ACCOUNT, isConnected: true, onContextChange: () => () => {} },
					governance: {
						get userState() {
							return userState;
						},
						get userStateError() {
							return userStateError;
						},
						fetchUserState,
						// About 2.7e12 LQTY·seconds over 1e18 for 100 LQTY a year old
						userVotingPower: 100n * 31_536_000n * 10n ** 18n,
						get userVotingPowerShare() {
							return share;
						},
						refresh: vi.fn()
					}
				}) satisfies StoresMock
		);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'shows the share of all staked voting power',
		async () => {
			const target = await mountPage();
			expect(votingPowerCard(target)).toBe('2.50%');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows "—" while the share is unknown',
		async () => {
			share = null;
			const target = await mountPage();
			expect(votingPowerCard(target)).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	function stakeCard(target: HTMLElement) {
		const card = [...target.querySelectorAll('.stat-card')].find(
			(el) => el.querySelector('.stat-label')?.textContent?.trim() === 'Your Stake'
		);
		return card?.textContent?.replace(/\s+/g, ' ');
	}

	// While the stake is unread, or when it couldn't be, the card read
	// "0.00 LQTY"
	it(
		'shows "—" for the stake until it is read, and the amount after',
		async () => {
			userState = null;
			const unread = await mountPage();
			expect(stakeCard(unread)).toContain('—');
			expect(stakeCard(unread)).not.toMatch(/0\.00/);
			cleanup?.();

			userState = { stakedLQTY: 100n * 10n ** 18n };
			expect(stakeCard(await mountPage())).toContain('100.00');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says the stake couldn’t be loaded, and reads it again on Retry',
		async () => {
			userState = null;
			userStateError = new Error('rpc down');
			const target = await mountPage();

			expect(target.textContent).toContain('Couldn’t load your staked LQTY.');
			expect(target.textContent).not.toContain('Refresh the page');
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(fetchUserState).toHaveBeenCalledWith(ACCOUNT);
		},
		MOUNT_TEST_TIMEOUT
	);
});
