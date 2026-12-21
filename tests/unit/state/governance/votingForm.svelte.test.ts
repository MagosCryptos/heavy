import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import type {
	Address,
	GovernancePeriod,
	GovernanceUserState,
	InitiativeStatus,
	UserAllocation
} from '#lib/types/index.js';
import { showModel } from '../../../mocks/show.svelte.js';
import type { StateMock } from '../../../mocks/stateMock.js';

/**
 * The vote page's form: what a vote sends, and what holds it back. The rules it
 * goes by have tests of their own (rules.test.ts); these are of its use of them.
 */

const ME = '0x1111111111111111111111111111111111111111' as Address;
const ALPHA = '0x00000000000000000000000000000000000000a1' as Address;
const BETA = '0x00000000000000000000000000000000000000a2' as Address;
const GAMMA = '0x00000000000000000000000000000000000000a3' as Address;
const WAD = 10n ** 18n;

// What the page's state objects hold
const held = $state({
	address: ME as Address | undefined,
	userState: null as GovernanceUserState | null,
	period: 'voting' as GovernancePeriod,
	listed: [ALPHA, BETA, GAMMA],
	/** What the chain says of each initiative; one left out is unread */
	statuses: {} as Record<Address, InitiativeStatus>
});
const stateOf = (address: Address) => {
	const status = held.statuses[address];
	return status && { address, status, lastEpochClaim: 0n, claimableAmount: 0n };
};
vi.mock('#lib/state/index.js', (): StateMock => ({
	wallet: {
		get address() {
			return held.address;
		},
		get isConnected() {
			return held.address !== undefined;
		}
	},
	governance: {
		get userState() {
			return held.userState;
		},
		get period() {
			return held.period;
		},
		get initiativeStates() {
			return Object.fromEntries(
				held.listed.flatMap((address) => {
					const state = stateOf(address);
					return state ? [[address, state]] : [];
				})
			);
		},
		get initiatives() {
			return held.listed.map((address) => ({ address }));
		},
		getInitiativesWithData: () =>
			held.listed.map((address) => ({ address, state: stateOf(address) }))
	}
}));

const { VotingForm } = await import('#lib/state/governance/votingForm.svelte.js');

/** 100 LQTY staked, with these votes on the chain, in LQTY */
function stake(votes: Partial<Record<Address, { for: bigint } | { against: bigint }>>) {
	const allocations = Object.entries(votes).map(([initiative, vote]): UserAllocation => ({
		initiative: initiative as Address,
		voteLQTY: 'for' in vote! ? vote.for * WAD : 0n,
		voteOffset: 0n,
		vetoLQTY: 'against' in vote! ? vote.against * WAD : 0n,
		vetoOffset: 0n
	}));
	held.userState = {
		unallocatedLQTY: 0n,
		unallocatedOffset: 0n,
		allocatedLQTY: 100n * WAD,
		allocatedOffset: 0n,
		stakedLQTY: 100n * WAD,
		stakedOffset: 0n,
		allocations
	};
}

/** The form as the page shows it */
const create = () =>
	showModel(
		() => new VotingForm(() => {}),
		(form) => [form.rows, form.totalBps, form.canSubmit, form.isResettingAll]
	);

describe('VotingForm', () => {
	beforeEach(() => {
		held.address = ME;
		held.period = 'voting';
		held.listed = [ALPHA, BETA, GAMMA];
		held.statuses = { [ALPHA]: 'claimable', [BETA]: 'skip', [GAMMA]: 'claimed' };
		stake({});
	});

	// An unread status counted as an inactive initiative's: an account with all
	// its stake allocated was shown "Allocated 0.0%", every row as "Inactive", and
	// "Withdraw All Votes" where it would have pressed to cast them
	describe('while the initiatives’ statuses are unread', () => {
		beforeEach(() => {
			stake({ [ALPHA]: { for: 60n }, [BETA]: { for: 40n } });
			held.statuses = {};
		});

		it('counts the votes the account has, and casts and withdraws none until they are read', () => {
			const form = create();

			expect([form.statusesUnread, form.totalBps]).toEqual([true, 10_000]);
			expect([form.canSubmit, form.isResettingAll]).toEqual([false, false]);

			held.statuses = { [ALPHA]: 'claimable', [BETA]: 'skip', [GAMMA]: 'claimed' };
			flushSync();

			expect([form.statusesUnread, form.totalBps]).toEqual([false, 10_000]);
			expect(form.canSubmit).toBe(true);
		});

		it('lists every initiative, and calls none inactive', () => {
			const form = create();

			expect(form.rows.map((row) => [row.initiative.address, row.inactiveLabel])).toEqual([
				[ALPHA, 'Status unknown'],
				[BETA, 'Status unknown'],
				[GAMMA, 'Status unknown']
			]);
		});
	});

	// The contract refuses a whole vote that names one: whoever still had votes
	// on it could cast none
	it('keeps a vote on an initiative that takes none out of what is counted and sent', () => {
		held.statuses = { [ALPHA]: 'claimable', [BETA]: 'disabled', [GAMMA]: 'claimed' };
		stake({ [ALPHA]: { for: 60n }, [BETA]: { for: 40n } });
		const form = create();
		form.change(GAMMA, 'against', 40);
		flushSync();

		expect(form.totalBps).toBe(10_000);
		expect(form.canSubmit).toBe(true);
		expect(form.allocationsFor(100n * WAD)).toEqual([
			{ initiative: ALPHA, vote: 'for', amount: 60n * WAD },
			{ initiative: GAMMA, vote: 'against', amount: 40n * WAD }
		]);
	});

	it.each([
		[100, true],
		[101, false]
	])('casts no more than the whole stake: %i%% of it', (percent, castable) => {
		const form = create();
		form.change(ALPHA, 'for', 60);
		form.change(BETA, 'for', percent - 60);
		flushSync();

		expect(form.canSubmit).toBe(castable);
	});

	it('withdraws every vote when all are cleared, and offers nothing where there are none', () => {
		stake({ [ALPHA]: { for: 60n } });
		const form = create();
		expect([form.isResettingAll, form.canSubmit]).toEqual([false, true]);

		form.reset();
		flushSync();
		expect([form.isResettingAll, form.canSubmit]).toEqual([true, true]);
		expect(form.allocationsFor(100n * WAD)).toEqual([]);

		stake({});
		flushSync();
		expect([form.isResettingAll, form.canSubmit]).toEqual([false, false]);
	});

	// Governance takes no new or larger upvote in the epoch's last day
	describe('during the cutoff', () => {
		beforeEach(() => stake({ [ALPHA]: { for: 60n }, [BETA]: { against: 10n } }));

		it.each([
			['a larger upvote', ALPHA, 'for', 61, false],
			['a new upvote', GAMMA, 'for', 1, false],
			['an upvote in a downvote’s place', BETA, 'for', 10, false],
			['the upvote as it is', ALPHA, 'for', 60, true],
			['a smaller upvote', ALPHA, 'for', 59, true],
			['a downvote in an upvote’s place', ALPHA, 'against', 90, true],
			['a larger downvote', BETA, 'against', 40, true]
		] as const)('%s: can it be cast', (_, initiative, vote, percent, castable) => {
			const form = create();
			form.change(initiative, vote, percent);
			flushSync();
			const row = () => form.rows.find((each) => each.initiative.address === initiative);
			expect([form.canSubmit, row()?.cutoffError]).toEqual([true, false]);

			held.period = 'cutoff';
			flushSync();
			expect([form.canSubmit, row()?.cutoffError]).toEqual([castable, !castable]);
		});

		// What is sent leaves it out
		it('a larger upvote on an initiative that has died since holds up nothing', () => {
			const form = create();
			form.change(ALPHA, 'for', 61);
			held.period = 'cutoff';
			held.statuses = { ...held.statuses, [ALPHA]: 'disabled' };
			flushSync();

			expect(form.canSubmit).toBe(true);
			expect(form.allocationsFor(100n * WAD).map((a) => a.initiative)).toEqual([BETA]);
		});
	});

	// No row shows it, so nothing on the page would say that it is voted on
	it('neither counts nor sends an edit on an initiative that has left the list', () => {
		const form = create();
		form.change(ALPHA, 'for', 60);
		form.change(BETA, 'against', 40);

		held.listed = [ALPHA, GAMMA];
		flushSync();

		expect(form.totalBps).toBe(6_000);
		expect(form.allocationsFor(100n * WAD).map((a) => a.initiative)).toEqual([ALPHA]);
	});
});
