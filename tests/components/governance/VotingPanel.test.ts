import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import { flushSync } from 'svelte';
import type { GovernanceState } from '#lib/types/index.js';
import type { InitiativeAllocation } from '#lib/types/index.js';
import { landFlow } from '../../mocks/flowLanded.js';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * The vote page without a wallet. The panel refreshed governance only for a
 * connected address, so with none the epoch and initiatives never loaded and
 * it said "Loading governance state..." for good.
 */

const STATE: GovernanceState = {
	epoch: 5n,
	epochStart: BigInt(Math.floor(Date.now() / 1000) - 3600),
	cutoffStart: BigInt(Math.floor(Date.now() / 1000) - 3600 + 518400),
	epochEnd: BigInt(Math.floor(Date.now() / 1000) - 3600 + 604800),
	countedVoteLQTY: 0n,
	countedVoteOffset: 0n
};

let refresh: ReturnType<typeof vi.fn>;
let governanceState: GovernanceState | null;
let governanceStateError: Error | null;
let initiativesError: Error | null;
let initiativesReading: boolean;
let initiatives: { address: string; name: string }[];
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPanel() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Panel = (await import('../../../src/lib/components/governance/VotingPanel.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, { target, props: { Inner: Panel, flowContext } });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

describe('VotingPanel without a wallet', () => {
	beforeEach(() => {
		vi.resetModules();
		refresh = vi.fn();
		governanceState = STATE;
		governanceStateError = null;
		initiativesError = null;
		initiativesReading = false;
		initiatives = [];
		vi.doMock('#lib/state/index.js', () => ({
			wallet: {
				address: undefined,
				isConnected: false,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			governance: {
				// The chain's time, which the epoch timer counts down by
				blockTime: BigInt(Math.floor(Date.now() / 1000)),
				get governanceState() {
					return governanceState;
				},
				get governanceStateError() {
					return governanceStateError;
				},
				period: 'voting',
				userState: null,
				userStateError: null,
				userVotingPowerShare: null,
				get initiatives() {
					return initiatives;
				},
				initiativeStates: {},
				initiativesLoading: false,
				get initiativesReading() {
					return initiativesReading;
				},
				get initiativesError() {
					return initiativesError;
				},
				getInitiativesWithData: () =>
					initiatives.map((initiative) => ({ ...initiative, state: { status: 'claimable' } })),
				refresh
			}
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'shows governance with no account, and asks for a wallet to vote',
		async () => {
			const target = await mountPanel();

			// Showing it is what reads it: the panel asks the state object for nothing
			expect(refresh).not.toHaveBeenCalled();
			expect(target.querySelector('.epoch-number')?.textContent).toBe('5');
			expect(target.textContent).toContain('Connect a wallet to vote.');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Every source failing used to leave an empty list and no message
	it(
		'says the initiatives couldn’t be loaded, and retries them',
		async () => {
			initiativesError = new Error('Fetch failed');
			const target = await mountPanel();

			expect(target.textContent).toContain('Couldn’t load the initiatives');
			expect(refresh).not.toHaveBeenCalled();
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(refresh).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'keeps the alert, saying it is retrying, while they are read again',
		async () => {
			initiativesError = new Error('Fetch failed');
			initiativesReading = true;
			const target = await mountPanel();

			expect(target.textContent).toContain('Couldn’t load the initiatives');
			expect(target.textContent).toContain('Retrying…');
			expect(target.textContent).not.toContain('Loading initiatives');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'keeps the last list under a warning when a refresh fails',
		async () => {
			initiatives = [
				{ address: '0x2222222222222222222222222222222222222222', name: 'Some initiative' }
			];
			initiativesError = new Error('Fetch failed');
			const target = await mountPanel();

			expect(target.textContent).toContain('Couldn’t refresh the initiatives');
			expect(target.textContent).toContain('may be out of date');
			expect(target.textContent).toContain('Some initiative');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says the epoch couldn’t be loaded instead of loading for good',
		async () => {
			governanceState = null;
			governanceStateError = new Error('Failed to read governance state');
			const target = await mountPanel();

			expect(target.textContent).toContain("Couldn't load the governance epoch");
			expect(target.textContent).not.toContain('Loading governance state');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('VotingPanel with a stake', () => {
	const ACCOUNT = '0x1111111111111111111111111111111111111111';
	const INITIATIVE = '0x2222222222222222222222222222222222222222';
	let refreshUserState: ReturnType<typeof vi.fn>;
	let startFlow: ReturnType<typeof vi.fn>;
	let userStateError: Error | null;

	beforeEach(() => {
		vi.resetModules();
		refreshUserState = vi.fn();
		startFlow = vi.fn().mockResolvedValue(true);
		userStateError = null;
		const initiative = { address: INITIATIVE, name: 'Some initiative' };
		vi.doMock('#lib/state/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			governance: {
				// The chain's time, which the epoch timer counts down by
				blockTime: BigInt(Math.floor(Date.now() / 1000)),
				governanceState: STATE,
				governanceStateError: null,
				period: 'voting',
				// Half the stake already votes for the initiative
				userState: {
					stakedLQTY: 100n,
					allocations: [{ initiative: INITIATIVE, voteLQTY: 50n, vetoLQTY: 0n }]
				},
				get userStateError() {
					return userStateError;
				},
				userVotingPowerShare: null,
				initiatives: [initiative],
				initiativeStates: { [INITIATIVE]: { status: 'claimable' } },
				initiativesLoading: false,
				initiativesError: null,
				getInitiativesWithData: () => [{ ...initiative, state: { status: 'claimable' } }],
				refresh: vi.fn(),
				refreshUserState
			}
		}));
		flowContext = standInFlowContext(startFlow);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'says the stake couldn’t be loaded, and reads it again on Retry',
		async () => {
			userStateError = new Error('rpc down');
			const target = await mountPanel();

			expect(target.textContent).toContain('Couldn’t load your staked LQTY.');
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(refreshUserState).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens (it reads the
	// account's allocations), so a failure there has no transaction UI to show
	// it; and until it returns a second click would start a second flow
	describe('while the votes are cast', () => {
		const buttonLabelled = (target: HTMLElement, text: string) =>
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

		it(
			'says why the votes could not be prepared, and casts again',
			async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				startFlow.mockRejectedValueOnce(new Error('allocations unreadable'));
				const target = await mountPanel();
				await vi.waitFor(() => expect(buttonLabelled(target, 'Cast Votes').disabled).toBe(false));

				buttonLabelled(target, 'Cast Votes').click();
				await vi.waitFor(() => expect(target.textContent).toContain('Votes not submitted'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: allocations unreadable'
				);
				expect(buttonLabelled(target, 'Cast Votes').disabled).toBe(false);

				buttonLabelled(target, 'Cast Votes').click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Votes not submitted'));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'holds the vote and reset buttons, and says Submitting',
			async () => {
				let release!: (started: boolean) => void;
				startFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await mountPanel();
				await vi.waitFor(() => expect(buttonLabelled(target, 'Cast Votes').disabled).toBe(false));

				buttonLabelled(target, 'Cast Votes').click();
				await vi.waitFor(() =>
					expect(buttonLabelled(target, 'Submitting...')?.disabled).toBe(true)
				);
				expect(buttonLabelled(target, 'Reset Votes').disabled).toBe(true);

				release(true);
				await vi.waitFor(() => expect(buttonLabelled(target, 'Cast Votes')?.disabled).toBe(false));
				expect(buttonLabelled(target, 'Reset Votes').disabled).toBe(false);
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});

describe('VotingPanel allocations', () => {
	const A = '0x1111111111111111111111111111111111111111';
	const B = '0x3333333333333333333333333333333333333333';
	const INITIATIVES = [
		{ address: '0x00000000000000000000000000000000000000a1', name: 'Alpha' },
		{ address: '0x00000000000000000000000000000000000000a2', name: 'Beta' },
		{ address: '0x00000000000000000000000000000000000000a3', name: 'Gamma' }
	] as const;
	const WAD = 10n ** 18n;

	type UserState = {
		stakedLQTY: bigint;
		allocations: { initiative: string; voteLQTY: bigint; vetoLQTY: bigint }[];
	};
	let wallet: ReturnType<
		typeof import('../../mocks/reactiveWallet.svelte.js').createReactiveWallet
	>;
	let stateObject: { userState: UserState | null };
	let startFlow: ReturnType<typeof vi.fn>;
	let period: 'voting' | 'cutoff';
	// An initiative's on-chain status, by address; the others are claimable
	let statuses: Record<string, string>;
	const statusOf = (address: string) => statuses[address] ?? 'claimable';
	// Whether the initiatives' states have been read, and are being read
	let statesRead: boolean;
	let statesReading: boolean;
	let refresh: ReturnType<typeof vi.fn>;
	const stateOf = (address: string) => (statesRead ? { status: statusOf(address) } : undefined);

	const allocation = (index: number, voteLQTY: bigint) => ({
		initiative: INITIATIVES[index]!.address,
		voteLQTY,
		vetoLQTY: 0n
	});

	beforeEach(async () => {
		vi.resetModules();
		// Imported after the reset, so the panel's effects can track them
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		const { createReactiveState } = await import('../../mocks/reactiveState.svelte.js');
		wallet = createReactiveWallet(A);
		stateObject = createReactiveState({ userState: null as UserState | null });
		startFlow = vi.fn().mockResolvedValue(true);
		period = 'voting';
		statuses = {};
		statesRead = true;
		statesReading = false;
		refresh = vi.fn();
		vi.doMock('#lib/state/index.js', () => ({
			wallet,
			governance: {
				// The chain's time, which the epoch timer counts down by
				blockTime: BigInt(Math.floor(Date.now() / 1000)),
				governanceState: STATE,
				governanceStateError: null,
				get period() {
					return period;
				},
				get userState() {
					return stateObject.userState;
				},
				userStateError: null,
				userVotingPowerShare: null,
				initiatives: INITIATIVES,
				get initiativeStates() {
					return statesRead
						? Object.fromEntries(INITIATIVES.map((i) => [i.address, stateOf(i.address)]))
						: {};
				},
				get initiativeStatesReading() {
					return statesReading;
				},
				initiativesLoading: false,
				initiativesError: null,
				getInitiativesWithData: () => INITIATIVES.map((i) => ({ ...i, state: stateOf(i.address) })),
				refresh,
				refreshUserState: vi.fn()
			}
		}));
		flowContext = standInFlowContext(startFlow);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	const castButton = (target: HTMLElement) =>
		[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Cast Votes')!;
	const allocated = (target: HTMLElement) =>
		[...target.querySelectorAll('.stat')]
			.find((el) => el.querySelector('.stat-label')?.textContent?.trim() === 'Allocated')
			?.querySelector('.stat-value')
			?.textContent?.trim();
	const sliderValues = (target: HTMLElement) =>
		[...target.querySelectorAll<HTMLInputElement>('input[type="range"]')].map((s) => s.value);

	// The form is seeded from the stake's votes until the user edits it. A
	// confirmed vote seeds it again, but from the votes the chain holds after
	// the refresh, not from the ones read before the vote
	it(
		'shows the votes again from the refreshed stake once a vote is confirmed',
		async () => {
			stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [allocation(0, 14n * WAD)] };
			const target = await mountPanel();
			await vi.waitFor(() => expect(allocated(target)).toBe('14.0%'));
			const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;
			slider.value = '40';
			slider.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			await vi.waitFor(() => expect(allocated(target)).toBe('40.0%'));
			castButton(target).click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));

			// The stake data is read again after the vote lands
			let release!: () => void;
			const { onInvalidate } = await import('#lib/web3state/testing.svelte.js');
			const stop = onInvalidate('stake', async () => {
				await new Promise<void>((resolve) => (release = resolve));
				stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [allocation(0, 25n * WAD)] };
			});
			const landed = landFlow(startFlow.mock.calls[0]);

			// Until it has been, the form stays as the user left it
			await vi.waitFor(() => expect(release).toBeTypeOf('function'));
			flushSync();
			expect(allocated(target)).toBe('40.0%');

			release();
			await landed;
			await vi.waitFor(() => expect(allocated(target)).toBe('25.0%'));
			stop();
		},
		MOUNT_TEST_TIMEOUT
	);

	// Governance refuses a new or larger upvote after day 6; the row says so by locking For
	it(
		'locks the For button of an initiative the user has not upvoted once the cutoff has begun',
		async () => {
			period = 'cutoff';
			stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [allocation(0, 14n * WAD)] };
			const target = await mountPanel();
			await vi.waitFor(() => expect(allocated(target)).toBe('14.0%'));

			const rows = [...target.querySelectorAll('.initiative-row')];
			const button = (row: Element, label: string) =>
				[...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

			// Alpha holds the upvote, and may reduce it; the others take no new one
			expect(rows.map((row) => button(row, 'For').disabled)).toEqual([false, true, true]);
			expect(rows.map((row) => button(row, 'Against').disabled)).toEqual([false, false, false]);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Without the states the page called every initiative inactive, and offered to
	// withdraw all the votes where the user would press to cast them
	it(
		'says the initiatives’ states couldn’t be read, casts nothing meanwhile, and reads them again',
		async () => {
			statesRead = false;
			stateObject.userState = {
				stakedLQTY: 100n * WAD,
				allocations: [allocation(0, 60n * WAD), allocation(1, 40n * WAD)]
			};
			const target = await mountPanel();
			await vi.waitFor(() => expect(allocated(target)).toBe('100.0%'));

			expect(target.textContent).toContain('Couldn’t load which initiatives take votes');
			expect(castButton(target).disabled).toBe(true);
			expect(target.textContent).not.toContain('Withdraw All Votes');

			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			expect(refresh).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says a Retry of the states is on its way',
		async () => {
			statesRead = false;
			statesReading = true;
			const target = await mountPanel();

			const retry = [...target.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === 'Retrying…'
			);
			expect(retry?.disabled).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A vote on an initiative that died stays on screen so it can be cleared; the rest are not offered
	it(
		'hides an inactive initiative unless the user has a vote on it, and says why it is inactive',
		async () => {
			statuses = { [INITIATIVES[1].address]: 'disabled', [INITIATIVES[2].address]: 'disabled' };
			stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [allocation(2, 10n * WAD)] };
			const target = await mountPanel();
			const names = () =>
				[...target.querySelectorAll('.initiative-name')].map((n) => n.textContent);
			// Seeded from the stake's votes; a vote on a dead initiative is not counted in "Allocated"
			await vi.waitFor(() => expect(names()).toEqual(['Gamma', 'Alpha']));
			expect(allocated(target)).toBe('0.0%');
			expect(target.querySelectorAll('.initiative-status')).toHaveLength(1);
			expect(target.querySelector('.initiative-status')?.textContent).toBe('Disabled');
		},
		MOUNT_TEST_TIMEOUT
	);

	// "Reset Votes" clears the form; this is what takes the votes back on the chain
	it(
		'offers to withdraw every vote once all are cleared, and sends a vote on nothing',
		async () => {
			stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [allocation(0, 60n * WAD)] };
			const target = await mountPanel();
			await vi.waitFor(() => expect(castButton(target).disabled).toBe(false));
			const button = (label: string) =>
				[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

			button('Reset Votes')!.click();
			await vi.waitFor(() => expect(button('Withdraw All Votes')?.disabled).toBe(false));
			expect(button('Cast Votes')).toBeUndefined();

			button('Withdraw All Votes')!.click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0]).toMatchObject({
				initiativesToReset: [INITIATIVES[0].address],
				allocations: []
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	// Percentages as floats summed to 100.00000000000001 for this split
	it(
		'casts a full allocation of 14%, 55% and 31%',
		async () => {
			stateObject.userState = {
				stakedLQTY: 100n * WAD,
				allocations: [allocation(0, 14n * WAD), allocation(1, 55n * WAD), allocation(2, 31n * WAD)]
			};
			const target = await mountPanel();
			await vi.waitFor(() => expect(allocated(target)).toBe('100.0%'));

			expect(castButton(target).disabled).toBe(false);
			castButton(target).click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(
				startFlow.mock.calls[0]![0].allocations.map((a: InitiativeAllocation) => a.amount)
			).toEqual([14n * WAD, 55n * WAD, 31n * WAD]);
		},
		MOUNT_TEST_TIMEOUT
	);

	// floor(0.57 * 10000) is 5699
	it(
		'sends exactly the share the slider says',
		async () => {
			stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [] };
			const target = await mountPanel();
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'For')!.click();
			await vi.waitFor(() => expect(target.querySelector('input[type="range"]')).toBeTruthy());
			const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;
			slider.value = '57';
			slider.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			await vi.waitFor(() => expect(castButton(target).disabled).toBe(false));

			castButton(target).click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0].allocations).toEqual([
				expect.objectContaining({ vote: 'for', amount: 57n * WAD })
			]);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'casts an Against as a veto of the share the slider says',
		async () => {
			stateObject.userState = { stakedLQTY: 100n * WAD, allocations: [] };
			const target = await mountPanel();
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Against')!
				.click();
			await vi.waitFor(() => expect(target.querySelector('input[type="range"]')).toBeTruthy());
			const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;
			slider.value = '40';
			slider.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			await vi.waitFor(() => expect(castButton(target).disabled).toBe(false));

			castButton(target).click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0].allocations).toEqual([
				expect.objectContaining({ vote: 'against', amount: 40n * WAD })
			]);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The alert was about the first account's votes
	it(
		'forgets a start failure when the account switches',
		async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			startFlow.mockRejectedValueOnce(new Error('allocations unreadable'));
			stateObject.userState = {
				stakedLQTY: 100n * WAD,
				allocations: [allocation(0, 50n * WAD)]
			};
			const target = await mountPanel();
			await vi.waitFor(() => expect(castButton(target).disabled).toBe(false));
			castButton(target).click();
			await vi.waitFor(() => expect(target.textContent).toContain('Votes not submitted'));

			stateObject.userState = null;
			wallet.address = B as `0x${string}`;
			flushSync();

			await vi.waitFor(() => expect(target.textContent).not.toContain('Votes not submitted'));
		},
		MOUNT_TEST_TIMEOUT
	);

	// The edits were the first account's; the second's votes never reseeded
	it(
		'starts from the new account’s votes after a switch, not the first one’s edits',
		async () => {
			stateObject.userState = {
				stakedLQTY: 100n * WAD,
				allocations: [allocation(0, 50n * WAD)]
			};
			const target = await mountPanel();
			await vi.waitFor(() => expect(sliderValues(target)).toEqual(['50']));
			// A edits: the share is cut to 10%
			const slider = target.querySelector<HTMLInputElement>('input[type="range"]')!;
			slider.value = '10';
			slider.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			await vi.waitFor(() => expect(sliderValues(target)).toEqual(['10']));

			// B connects: the state object drops A's stake at once, then reads B's
			stateObject.userState = null;
			wallet.address = B as `0x${string}`;
			flushSync();
			stateObject.userState = {
				stakedLQTY: 200n * WAD,
				allocations: [allocation(1, 80n * WAD)]
			};
			flushSync();

			await vi.waitFor(() => expect(sliderValues(target)).toEqual(['40']));
			expect(target.textContent).toContain('Beta');
		},
		MOUNT_TEST_TIMEOUT
	);
});
