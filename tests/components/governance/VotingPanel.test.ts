import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { GovernanceState } from '#lib/types/index.js';

/**
 * The vote page without a wallet. The panel refreshed governance only for a
 * connected address, so with none the epoch and initiatives never loaded and
 * it said "Loading governance state..." for good.
 */

const STATE: GovernanceState = {
	epoch: 5n,
	epochStart: BigInt(Math.floor(Date.now() / 1000) - 3600),
	epochEnd: BigInt(Math.floor(Date.now() / 1000) - 3600 + 604800),
	countedVoteLQTY: 0n,
	countedVoteOffset: 0n
};

let refresh: ReturnType<typeof vi.fn>;
let fetchGovernanceState: ReturnType<typeof vi.fn>;
let governanceState: GovernanceState | null;
let statesError: Error | null;
let initiativesError: Error | null;
let initiatives: { address: string; name: string }[];
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPanel() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Panel = (await import('../../../src/lib/components/governance/VotingPanel.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Panel, { target, props: {} });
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
		fetchGovernanceState = vi.fn();
		governanceState = STATE;
		statesError = null;
		initiativesError = null;
		initiatives = [];
		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: undefined,
				isConnected: false,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			governance: {
				get governanceState() {
					return governanceState;
				},
				get statesError() {
					return statesError;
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
				get initiativesError() {
					return initiativesError;
				},
				getInitiativesWithData: () =>
					initiatives.map((initiative) => ({ ...initiative, state: { status: 'claimable' } })),
				refresh,
				fetchGovernanceState
			}
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// The epoch ended an hour ago, by the clock
	const ROLLED: GovernanceState = {
		...STATE,
		epoch: 4n,
		epochStart: STATE.epochStart - 604800n,
		epochEnd: STATE.epochStart
	};

	// Only the epoch was read again at the roll: the initiatives' states, the
	// vote totals and the bribes went on showing the old epoch's
	it(
		'refreshes all of governance once the epoch has rolled',
		async () => {
			governanceState = ROLLED;
			fetchGovernanceState.mockImplementation(async () => {
				governanceState = STATE;
			});
			await mountPanel();

			await vi.waitFor(() => expect(fetchGovernanceState).toHaveBeenCalledTimes(1));
			await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
			expect(refresh).toHaveBeenLastCalledWith(undefined);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The chain's clock can be behind the page's; the timer asks again
	it(
		'reads only the epoch while the chain still answers with the old one',
		async () => {
			governanceState = ROLLED;
			await mountPanel();

			await vi.waitFor(() => expect(fetchGovernanceState).toHaveBeenCalledTimes(1));
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(refresh).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'loads governance with no account, and asks for a wallet to vote',
		async () => {
			const target = await mountPanel();

			expect(refresh).toHaveBeenCalledWith(undefined);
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
			expect(refresh).toHaveBeenCalledTimes(1);
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(refresh).toHaveBeenCalledTimes(2);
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
			statesError = new Error('Failed to read governance state');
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
	let fetchUserState: ReturnType<typeof vi.fn>;
	let startFlow: ReturnType<typeof vi.fn>;
	let userStateError: Error | null;

	beforeEach(() => {
		vi.resetModules();
		fetchUserState = vi.fn().mockResolvedValue(undefined);
		startFlow = vi.fn().mockResolvedValue(true);
		userStateError = null;
		const initiative = { address: INITIATIVE, name: 'Some initiative' };
		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			governance: {
				governanceState: STATE,
				statesError: null,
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
				fetchGovernanceState: vi.fn(),
				fetchUserState
			}
		}));
		vi.doMock('#lib/transactions/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/index.js')>()),
			txContext: { startFlow, isOpen: false, flow: null }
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
			const target = await mountPanel();

			expect(target.textContent).toContain('Couldn’t load your staked LQTY.');
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(fetchUserState).toHaveBeenCalledWith(ACCOUNT);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The form is seeded from the stake's votes until the user edits it; a
	// confirmed vote must read them again, or the form keeps the old ones
	it(
		"reads the stake's votes again once a vote is confirmed",
		async () => {
			const target = await mountPanel();
			const cast = [...target.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === 'Cast Votes'
			)!;
			await vi.waitFor(() => expect(cast.disabled).toBe(false));
			cast.click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0]).toMatchObject({
				flowId: 'allocateVotingPower',
				initiatives: [INITIATIVE],
				votes: [50n]
			});

			await startFlow.mock.calls[0]![2].onSuccess();
			expect(fetchUserState).toHaveBeenCalledWith(ACCOUNT);
		},
		MOUNT_TEST_TIMEOUT
	);
});
