import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { succeeded } from 'web3state-svelte/testing/stand-ins';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { GovernanceState, Initiative } from '#lib/types/index.js';
import { SAFE_UNSUPPORTED_MESSAGE } from '#lib/internals/web3/wallet/safeMessages.js';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';
import { landFlow } from '../../mocks/flowLanded.js';
import { testClient } from 'web3state-svelte/testing/stand-ins';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * The bribe scan reads two values per epoch for up to 52 epochs per bribe
 * initiative. It used to restart whenever the governance state object replaced an
 * object, which every refresh does with equal contents, and a superseded
 * scan carried on sending its reads.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const INITIATIVE = '0x2222222222222222222222222222222222222222' as const;

function governanceState(epoch: bigint): GovernanceState {
	return {
		epoch,
		epochStart: 1_700_000_000n,
		cutoffStart: 1_700_518_400n,
		epochEnd: 1_700_604_800n,
		countedVoteLQTY: 0n,
		countedVoteOffset: 0n
	};
}

const initiative: Initiative = {
	address: INITIATIVE,
	name: 'Bribes',
	isBribeInitiative: true
};

let stateObject: {
	governanceState: GovernanceState | null;
	initiatives: Initiative[];
	userState: object | null;
};

let wallet: ReturnType<typeof createReactiveWallet>;
// What each call of a batch answers, as the test says it
let mockReadContracts: Mock<
	(config: unknown, batch: { contracts: unknown[] }) => Promise<unknown[]>
>;
let mockUserHistory: ReturnType<typeof vi.fn>;
let mockTotalHistory: ReturnType<typeof vi.fn>;
/** What the bribe token says of itself: its symbol, then its decimals */
let bribeToken: [string, number];
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

/** A history as its reader hands it back, with every row there is */
const whole = (rows: object[]) => ({ rows, upTo: null });
const VOTES = { voteLQTY: 1n, vetoLQTY: 0n, voteOffset: 0n, vetoOffset: 0n };

/**
 * Each of `initiatives` owes the account a bribe: it votes 1 of their 2 LQTY
 * since epoch 1, and 10 tokens are left of the last completed epoch's bribe
 */
function owe(...initiatives: string[]) {
	mockUserHistory.mockImplementation(async () =>
		whole(initiatives.map((initiative) => ({ epoch: 1, initiative, ...VOTES })))
	);
	mockTotalHistory.mockImplementation(async () => whole([{ epoch: 1, ...VOTES, voteLQTY: 2n }]));
	mockReadContracts.mockImplementation(async (_config, { contracts }) => bribeOfTheLast(contracts));
}

/** What the calls for an initiative's epochs answer: nothing claimed, and a bribe in the last one alone */
const bribeOfTheLast = (contracts: unknown[]) =>
	contracts.map((_, i) =>
		i % 2 === 0 ? false : i === contracts.length - 1 ? [0n, 10n * 10n ** 18n, 0n] : [0n, 0n, 0n]
	);

async function mountPanel() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Panel = (await import('../../../src/lib/components/governance/ClaimBribesPanel.svelte'))
		.default;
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
	return { target, flushSync };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The last epoch a readContracts call asked about */
function lastEpochRead(call: unknown[]): bigint {
	const { contracts } = call[1] as { contracts: { args: readonly unknown[] }[] };
	return contracts.at(-1)!.args.at(-1) as bigint;
}

describe('ClaimBribesPanel scan', () => {
	beforeEach(async () => {
		vi.resetModules();
		const { createReactiveState } = await import('../../mocks/reactiveState.svelte.js');
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		stateObject = createReactiveState({
			governanceState: governanceState(10n),
			initiatives: [initiative],
			userState: {}
		});

		// Nothing claimable: unclaimed, but no bribe left in any epoch
		mockReadContracts = vi.fn(async (_config, { contracts }: { contracts: unknown[] }) =>
			contracts.map((_, i) => (i % 2 === 0 ? false : [0n, 0n, 0n]))
		);
		// The account votes for the initiative: one it never voted for is not scanned
		mockUserHistory = vi.fn(async () => whole([{ epoch: 1, initiative: INITIATIVE, ...VOTES }]));
		mockTotalHistory = vi.fn(async () => whole([{ epoch: 1, ...VOTES }]));
		bribeToken = ['TKN', 18];

		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>())
		}));
		// The read config stands in: the app's own holds a client that batches
		// through Multicall3, and the layer reads through the client its config
		// holds, so with it every read here would go out merged. This one's
		// batches nothing, so each read is the viem action replaced below
		vi.doMock('#lib/internals/web3/config.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/web3/config.js')>()),
			wagmiConfig: { chains: [], getClient: () => testClient }
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			// The initiative's own list holds every total the history names:
			// the scan asks, in a batch of its own, before a claim names one,
			// and the token what it is
			multicall: async (config: unknown, batch: { contracts: { functionName: string }[] }) => {
				const asked = batch.contracts[0]?.functionName;
				return succeeded(
					asked === 'totalLQTYAllocatedByEpoch'
						? batch.contracts.map(() => [1n, 0n])
						: asked === 'symbol'
							? bribeToken
							: await mockReadContracts(config, batch)
				);
			}
		}));

		wallet = createReactiveWallet(ACCOUNT);
		vi.doMock('#lib/state/index.js', () => ({
			wallet,
			governance: {
				get governanceState() {
					return stateObject.governanceState;
				},
				get initiatives() {
					return stateObject.initiatives;
				},
				get userState() {
					return stateObject.userState;
				},
				initiativeBribes: {}
			}
		}));
		vi.doMock('#lib/internals/governance/readers.js', () => ({
			fetchUserAllocationHistory: mockUserHistory,
			fetchTotalAllocationHistory: mockTotalHistory
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'doesn’t rescan when a refresh replaces the state object’s objects with equal ones',
		async () => {
			const { flushSync } = await mountPanel();
			await vi.waitFor(() => expect(mockReadContracts).toHaveBeenCalledTimes(1));

			stateObject.governanceState = governanceState(10n);
			stateObject.initiatives = [{ ...initiative }];
			stateObject.userState = {};
			flushSync();
			await tick();

			expect(mockUserHistory).toHaveBeenCalledTimes(1);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// An empty history means "never voted", so a history that couldn't be
	// read said "No bribes available to claim" to a voter who had some
	it(
		'says the bribes couldn’t be loaded when the voting history can’t be read, and rescans on Retry',
		async () => {
			mockUserHistory.mockRejectedValueOnce(new Error('history down'));
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { target } = await mountPanel();

			await vi.waitFor(() =>
				expect(target.textContent).toContain('Failed to load claimable bribes')
			);
			expect(target.textContent).not.toContain('No bribes available to claim');

			// The alert stays while it scans, and its button says that it does
			mockUserHistory.mockReturnValueOnce(new Promise(() => {}));
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			await vi.waitFor(() => expect(mockUserHistory).toHaveBeenCalledTimes(2));
			await vi.waitFor(() => expect(target.textContent).toContain('Retrying…'));
			expect(target.textContent).toContain('Failed to load claimable bribes');
			expect(target.textContent).not.toContain('Checking for claimable bribes');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says the bribes couldn’t be loaded when an initiative’s total allocations can’t be read',
		async () => {
			mockTotalHistory.mockRejectedValueOnce(new Error('totals down'));
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { target } = await mountPanel();

			await vi.waitFor(() =>
				expect(target.textContent).toContain('Failed to load claimable bribes')
			);
			expect(target.textContent).not.toContain('No bribes available to claim');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A scan cut short by the disconnect never reached its `finally`, and the
	// spinner stayed where "Connect wallet" belongs
	it(
		'asks to connect, not to wait, when the wallet disconnects mid-scan',
		async () => {
			mockUserHistory.mockImplementationOnce(() => new Promise(() => {}));
			const { target, flushSync } = await mountPanel();
			await vi.waitFor(() => expect(mockUserHistory).toHaveBeenCalledTimes(1));
			expect(target.textContent).toContain('Checking for claimable bribes');

			wallet.address = undefined;
			flushSync();

			expect(target.textContent).toContain('Connect wallet to view claimable bribes');
			expect(target.textContent).not.toContain('Checking for claimable bribes');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'drops the previous account’s bribes and error on a disconnect',
		async () => {
			mockUserHistory.mockRejectedValueOnce(new Error('history down'));
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { target, flushSync } = await mountPanel();
			await vi.waitFor(() =>
				expect(target.textContent).toContain('Failed to load claimable bribes')
			);

			wallet.address = undefined;
			flushSync();

			expect(target.textContent).not.toContain('Failed to load claimable bribes');
			expect(target.textContent).toContain('Connect wallet to view claimable bribes');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'stops a superseded scan before it sends its reads',
		async () => {
			let releaseFirst!: (history: unknown) => void;
			mockUserHistory.mockImplementationOnce(
				() => new Promise((resolve) => (releaseFirst = resolve))
			);
			const { flushSync } = await mountPanel();
			await vi.waitFor(() => expect(mockUserHistory).toHaveBeenCalledTimes(1));

			// A new epoch starts a new scan while the first waits on its history
			stateObject.governanceState = governanceState(11n);
			flushSync();
			await vi.waitFor(() => expect(mockReadContracts).toHaveBeenCalledTimes(1));

			releaseFirst(whole([{ epoch: 1, initiative: INITIATIVE, ...VOTES }]));
			await tick();
			await tick();

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			// The reads that went out are the new epoch's: completed epochs end at 10
			expect(lastEpochRead(mockReadContracts.mock.calls[0]!)).toBe(10n);
		},
		MOUNT_TEST_TIMEOUT
	);
	// Whatever answers bribeToken() is listed as taking bribes: one contract
	// that reverts once put "Failed to load claimable bribes" in place of
	// every initiative's bribes
	it(
		'names an initiative whose bribes could not be read, beside what the others owe',
		async () => {
			const OTHER = '0x3333333333333333333333333333333333333333' as const;
			stateObject.initiatives = [
				initiative,
				{ ...initiative, address: OTHER, name: 'Broken bribes' }
			];
			owe(INITIATIVE, OTHER);
			mockReadContracts.mockImplementation(async (_config, { contracts }) => {
				if ((contracts[0] as { address: string }).address === OTHER) {
					throw new Error('execution reverted');
				}
				return bribeOfTheLast(contracts);
			});
			const { target } = await mountPanel();

			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));
			const warning = target.querySelector('.alert.warning')?.textContent?.replace(/\s+/g, ' ');
			expect(warning).toContain('Broken bribes: what it owes is not listed');
			expect(target.textContent).not.toContain('Failed to load claimable bribes');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Each initiative pays its own token, and the summary added them all into
	// one "Total Tokens" number
	it(
		'lists each bribe token by address, without summing different tokens',
		async () => {
			const TOKEN_A = '0x00000000000000000000000000000000000000aa' as const;
			const TOKEN_B = '0x00000000000000000000000000000000000000bb' as const;
			const OTHER = '0x3333333333333333333333333333333333333333' as const;
			stateObject.initiatives = [
				{ ...initiative, bribeToken: TOKEN_A },
				{ ...initiative, address: OTHER, name: 'Other bribes', bribeToken: TOKEN_B }
			];
			// The user's 1 LQTY and the initiative's 2 at every epoch: half of what's left
			owe(INITIATIVE, OTHER);
			const { target } = await mountPanel();

			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(2));
			const links = [...target.querySelectorAll<HTMLAnchorElement>('.bribe-item .token-label a')];
			expect(links.map((a) => a.title)).toEqual([TOKEN_A, TOKEN_B]);
			expect(target.querySelector('.bribes-summary')?.textContent).not.toContain('Total Tokens');
		},
		MOUNT_TEST_TIMEOUT
	);

	// Once a claim is confirmed the bribe is claimed: the panel scans again
	// rather than keep offering it
	it(
		'scans again once a claim is confirmed',
		async () => {
			const startFlow = vi.fn().mockResolvedValue(true);
			flowContext = standInFlowContext(startFlow);
			stateObject.initiatives = [
				{ ...initiative, bribeToken: '0x00000000000000000000000000000000000000aa' }
			];
			owe(INITIATIVE);
			const { target } = await mountPanel();
			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));

			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Claim All Bribes')!
				.click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));

			const scans = mockUserHistory.mock.calls.length;
			await landFlow(startFlow.mock.calls[0]);
			expect(mockUserHistory.mock.calls.length).toBe(scans + 1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A Safe user without a Safe Transaction Service got "Failed to claim
	// bribes" and no reason, the only flow start that didn't say why
	it(
		'says why a claim could not start',
		async () => {
			const startFlow = vi.fn().mockRejectedValue(new Error(SAFE_UNSUPPORTED_MESSAGE));
			flowContext = standInFlowContext(startFlow);
			vi.spyOn(console, 'error').mockImplementation(() => {});
			stateObject.initiatives = [
				{ ...initiative, bribeToken: '0x00000000000000000000000000000000000000aa' }
			];
			owe(INITIATIVE);
			const { target } = await mountPanel();
			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));

			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Claim All Bribes')!
				.click();

			await vi.waitFor(() =>
				expect(target.querySelector('[role="alert"]')?.textContent).toContain(
					SAFE_UNSUPPORTED_MESSAGE
				)
			);

			// The bribes stay to claim: a start failure isn't a failed scan, so the
			// list isn't replaced and Retry doesn't scan again
			expect(target.querySelectorAll('.bribe-item')).toHaveLength(1);
			expect(target.textContent).not.toContain('Failed to load claimable bribes');
			const scans = mockUserHistory.mock.calls.length;
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Claim All Bribes')!
				.click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
			expect(mockUserHistory.mock.calls.length).toBe(scans);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Read as 18 decimals, 5 USDC was "<0.0001"; and its name was known only
	// after a visit to the vote page
	it(
		'shows what is owed of a token in its own decimals, under its own name',
		async () => {
			bribeToken = ['USDC', 6];
			stateObject.initiatives = [
				{ ...initiative, bribeToken: '0x00000000000000000000000000000000000000aa' }
			];
			owe(INITIATIVE);
			mockReadContracts.mockImplementation(async (_config, { contracts }) =>
				contracts.map((_, i) =>
					i % 2 === 0 ? false : [0n, i === contracts.length - 1 ? 10_000_000n : 0n, 0n]
				)
			);
			const { target } = await mountPanel();
			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));

			// Which initiative owes it, by more than a name from a file
			const owes = target.querySelector<HTMLAnchorElement>('.bribe-item .bribe-info a')!;
			expect(owes.href).toBe(`https://etherscan.io/address/${INITIATIVE}`);

			const owed = target.querySelector('.bribe-item .token-amount')!;
			expect(owed.querySelector('.amount')?.textContent?.trim()).toBe('5.0000');
			expect(owed.textContent).toContain('USDC');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The contract refuses a claim that names another predecessor than its own
	it(
		'claims with the epochs the scan found, the account’s last vote and the initiative’s apart',
		async () => {
			const startFlow = vi.fn().mockResolvedValue(true);
			flowContext = standInFlowContext(startFlow);
			owe(INITIATIVE);
			mockUserHistory.mockResolvedValue(whole([{ epoch: 2, initiative: INITIATIVE, ...VOTES }]));
			mockTotalHistory.mockResolvedValue(whole([{ epoch: 3, ...VOTES, voteLQTY: 2n }]));
			const { target } = await mountPanel();
			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));

			for (const name of ['Claim', 'Claim All Bribes']) {
				startFlow.mockClear();
				await vi.waitFor(() => {
					const button = [...target.querySelectorAll('button')].find(
						(b) => b.textContent?.trim() === name && !b.disabled
					);
					button!.click();
				});

				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
				expect(startFlow.mock.calls[0]![0]).toEqual({
					recipeId: 'claimBribes',
					account: ACCOUNT,
					claims: [
						{
							initiative: INITIATIVE,
							epoch: 9n,
							prevLQTYAllocationEpoch: 2n,
							prevTotalLQTYAllocationEpoch: 3n
						}
					]
				});
			}
		},
		MOUNT_TEST_TIMEOUT
	);

	describe('while a claim starts', () => {
		async function mountWithOneBribe(startFlow: ReturnType<typeof vi.fn>) {
			flowContext = standInFlowContext(startFlow);
			stateObject.initiatives = [
				{ ...initiative, bribeToken: '0x00000000000000000000000000000000000000aa' }
			];
			owe(INITIATIVE);
			const { target } = await mountPanel();
			await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));
			return target;
		}

		const button = (target: HTMLElement, text: string) =>
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

		it(
			'says why a single bribe could not be claimed, and claims again',
			async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				const startFlow = vi.fn().mockRejectedValueOnce(new Error('proof read failed'));
				const target = await mountWithOneBribe(startFlow);

				button(target, 'Claim')!.click();
				await vi.waitFor(() => expect(target.textContent).toContain('Claim not started'));
				expect(target.textContent).toContain(
					'Could not prepare the transaction: proof read failed'
				);

				button(target, 'Claim')!.click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Claim not started'));
			},
			MOUNT_TEST_TIMEOUT
		);

		// The alert belonged to the last account's claim
		it(
			'forgets a start failure when the account changes',
			async () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				const startFlow = vi.fn().mockRejectedValueOnce(new Error('proof read failed'));
				const target = await mountWithOneBribe(startFlow);
				button(target, 'Claim All Bribes')!.click();
				await vi.waitFor(() => expect(target.textContent).toContain('Claim not started'));

				const scans = mockUserHistory.mock.calls.length;
				wallet.address = '0x3333333333333333333333333333333333333333';
				await vi.waitFor(() => expect(mockUserHistory.mock.calls.length).toBe(scans + 1));
				await vi.waitFor(() => expect(target.querySelectorAll('.bribe-item')).toHaveLength(1));

				expect(target.textContent).not.toContain('Claim not started');
			},
			MOUNT_TEST_TIMEOUT
		);

		it.each(['Claim All Bribes', 'Claim'])(
			'holds every claim button while "%s" starts',
			async (clicked) => {
				let release!: (started: boolean) => void;
				const startFlow = vi
					.fn()
					.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await mountWithOneBribe(startFlow);

				button(target, clicked)!.click();
				await vi.waitFor(() => expect(button(target, 'Claiming...')?.disabled).toBe(true));
				expect(button(target, 'Claim')?.disabled).toBe(true);

				release(true);
				await vi.waitFor(() => expect(button(target, 'Claim All Bribes')?.disabled).toBe(false));
				expect(button(target, 'Claim')?.disabled).toBe(false);
			},
			MOUNT_TEST_TIMEOUT
		);

		// The list went blank for a spinner at every scan after a claim. It stays
		// now, and what it offers may be what was just claimed: held until the
		// scan lands
		it(
			'keeps the list after a claim, its claims held until the scan again lands',
			async () => {
				const startFlow = vi.fn().mockResolvedValue(true);
				const target = await mountWithOneBribe(startFlow);
				button(target, 'Claim All Bribes')!.click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));

				let land!: (history: unknown) => void;
				mockUserHistory.mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
				// Not awaited: it settles once the scan it starts has
				const landed = landFlow(startFlow.mock.calls[0]);
				await vi.waitFor(() => expect(button(target, 'Claim All Bribes')?.disabled).toBe(true));

				expect(target.querySelectorAll('.bribe-item')).toHaveLength(1);
				expect(button(target, 'Claim')?.disabled).toBe(true);
				expect(target.textContent).not.toContain('Checking for claimable bribes');

				land(whole([]));
				await landed;
				await vi.waitFor(() =>
					expect(target.textContent).toContain('No bribes available to claim')
				);
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});
