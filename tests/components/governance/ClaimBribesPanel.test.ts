import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { GovernanceState, Initiative } from '#lib/types/index.js';

/**
 * The bribe scan reads two values per epoch for up to 52 epochs per bribe
 * initiative. It used to restart whenever the governance store replaced an
 * object, which every refresh does with equal contents, and a superseded
 * scan carried on sending its reads.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const INITIATIVE = '0x2222222222222222222222222222222222222222' as const;

function governanceState(epoch: bigint): GovernanceState {
	return {
		epoch,
		epochStart: 1_700_000_000n,
		epochEnd: 1_700_604_800n,
		period: 'voting',
		countedVoteLQTY: 0n,
		countedVoteOffset: 0n,
		secondsLeft: 0,
		daysLeft: 0
	};
}

const initiative: Initiative = {
	address: INITIATIVE,
	name: 'Bribes',
	registered: true,
	isBribeInitiative: true
};

let store: {
	governanceState: GovernanceState | null;
	initiatives: Initiative[];
	userState: object | null;
};

let mockReadContracts: ReturnType<typeof vi.fn>;
let mockUserHistory: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPanel() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Panel = (await import('../../../src/lib/components/governance/ClaimBribesPanel.svelte'))
		.default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Panel, { target, props: {} });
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
		store = createReactiveState({
			governanceState: governanceState(10n),
			initiatives: [initiative],
			userState: {}
		});

		// Nothing claimable: unclaimed, but no bribe left in any epoch
		mockReadContracts = vi.fn(async (_config, { contracts }: { contracts: unknown[] }) =>
			contracts.map((_, i) => (i % 2 === 0 ? false : [0n, 0n, 0n]))
		);
		mockUserHistory = vi.fn(async () => []);

		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>()),
			readContracts: mockReadContracts
		}));

		const wallet = createReactiveWallet(ACCOUNT);
		vi.doMock('#lib/stores/index.js', () => ({
			wallet,
			governance: {
				get governanceState() {
					return store.governanceState;
				},
				get initiatives() {
					return store.initiatives;
				},
				get userState() {
					return store.userState;
				},
				initiativeBribes: {},
				fetchUserAllocationHistory: mockUserHistory,
				fetchTotalAllocationHistory: vi.fn(async () => [])
			}
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'doesn’t rescan when a refresh replaces the store’s objects with equal ones',
		async () => {
			const { flushSync } = await mountPanel();
			await vi.waitFor(() => expect(mockReadContracts).toHaveBeenCalledTimes(1));

			store.governanceState = governanceState(10n);
			store.initiatives = [{ ...initiative }];
			store.userState = {};
			flushSync();
			await tick();

			expect(mockUserHistory).toHaveBeenCalledTimes(1);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'stops a superseded scan before it sends its reads',
		async () => {
			let releaseFirst!: (value: []) => void;
			mockUserHistory.mockImplementationOnce(
				() => new Promise((resolve) => (releaseFirst = resolve))
			);
			const { flushSync } = await mountPanel();
			await vi.waitFor(() => expect(mockUserHistory).toHaveBeenCalledTimes(1));

			// A new epoch starts a new scan while the first waits on its history
			store.governanceState = governanceState(11n);
			flushSync();
			await vi.waitFor(() => expect(mockReadContracts).toHaveBeenCalledTimes(1));

			releaseFirst([]);
			await tick();
			await tick();

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			// The reads that went out are the new epoch's: completed epochs end at 10
			expect(lastEpochRead(mockReadContracts.mock.calls[0]!)).toBe(10n);
		},
		MOUNT_TEST_TIMEOUT
	);
});
