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
let governanceState: GovernanceState | null;
let statesError: Error | null;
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
		governanceState = STATE;
		statesError = null;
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
				initiatives: [],
				initiativeStates: {},
				initiativesLoading: false,
				initiativesError: null,
				getInitiativesWithData: () => [],
				refresh,
				fetchGovernanceState: vi.fn()
			}
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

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
