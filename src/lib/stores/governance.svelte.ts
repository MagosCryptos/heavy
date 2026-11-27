import type {
	Address,
	Initiative,
	InitiativeState,
	InitiativeVoteTotals,
	InitiativeBribe,
	GovernancePeriod,
	GovernanceState,
	GovernanceUserState
} from '#lib/types/index.js';
import {
	governancePeriodAt,
	unstakeVoteEffect as unstakeVoteEffectOf,
	votingPowerShare
} from '#lib/internals/protocol/rules.js';
import {
	checkBribeInitiatives,
	fetchInitiativeAddresses,
	fetchKnownInitiatives,
	fetchTotalStake,
	fetchUserAllocationHistory,
	readCurrentEpochBribes,
	readGovernanceState,
	readInitiativeStates,
	readInitiativeVoteTotals
} from '#lib/internals/governance/readers.js';
import { readGovernanceUserState } from '#lib/internals/governance/userState.js';
import { createSequenceGuard } from '#lib/utils/reactive/sequenceGuard.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { registerAccountStore } from './accountStores.js';
import { wallet } from './wallet.svelte.js';
import { onInvalidate } from '#lib/utils/reactive/invalidation.js';
import { poll } from '#lib/utils/reactive/poll.js';

// Initiatives the user has ever allocated to (lowercased): these stay
// visible even when unregistered so the votes can still be cleared
async function userVotedInitiatives(account: Address): Promise<Set<string>> {
	const history = await fetchUserAllocationHistory(account);
	return new Set(history.map((a) => a.initiative.toLowerCase()));
}

// The initiatives to list: the registered ones plus any the account has voted
// on (upstream useVisibleInitiatives). An unregistered initiative with the
// account's votes must stay visible so those votes can be cleared.
async function readVisibleInitiatives(account: Address | null): Promise<Initiative[]> {
	const [initiativeAddresses, knownInitiatives, userVoted] = await Promise.all([
		fetchInitiativeAddresses(),
		fetchKnownInitiatives(),
		account ? userVotedInitiatives(account) : Promise.resolve(new Set<string>())
	]);

	const visible = initiativeAddresses.filter(
		(i) => i.registered || userVoted.has(i.address.toLowerCase())
	);

	const bribeInfo = await checkBribeInitiatives(visible.map((i) => i.address));

	return visible.map(({ address, registered }) => {
		const known = knownInitiatives[address.toLowerCase()];
		const bribe = bribeInfo[address];

		return {
			address,
			name: known?.name ?? 'Unknown Initiative',
			group: known?.group,
			url: known?.url,
			registered,
			isBribeInitiative: bribe?.isBribeInitiative ?? false,
			bribeToken: bribe?.bribeToken
		};
	});
}

// nowSec is in whole seconds, so the clock ticks once a second
const CLOCK_TICK_MS = 1000;

class GovernanceStore {
	// What each read holds. Each is a CachedResource: the account's initiatives and
	// user state are keyed by the account, the other lists by what they were
	// read for, so a read that lands for something no longer asked for is kept
	// under its own key and never shown as the current one's.
	#initiatives = new CachedResource<Initiative[], Address | null>({
		key: ['governanceInitiatives'],
		argKey: (account) => account?.toLowerCase() ?? '',
		read: (_previous, account) => readVisibleInitiatives(account),
		label: 'fetch initiatives',
		fallbackMessage: 'Failed to fetch initiatives'
	});
	#states = new CachedResource<Record<Address, InitiativeState>, Address[]>({
		key: ['governanceInitiativeStates'],
		argKey: (addresses) => addresses.join(),
		read: (_previous, addresses) => readInitiativeStates(addresses),
		label: 'fetch initiative states',
		fallbackMessage: 'Failed to fetch initiative states'
	});
	#voteTotals = new CachedResource<Record<Address, InitiativeVoteTotals>, Address[]>({
		key: ['governanceVoteTotals'],
		argKey: (addresses) => addresses.join(),
		read: (_previous, addresses) => readInitiativeVoteTotals(addresses),
		label: 'fetch initiative vote totals',
		fallbackMessage: 'Failed to fetch initiative vote totals'
	});
	#bribes = new CachedResource<
		Record<Address, InitiativeBribe>,
		{ initiatives: Initiative[]; epoch: bigint }
	>({
		key: ['governanceBribes'],
		argKey: ({ initiatives, epoch }) => `${epoch}:${initiatives.map((i) => i.address).join()}`,
		read: (_previous, { initiatives, epoch }) => readCurrentEpochBribes(initiatives, epoch),
		label: 'fetch current epoch bribes',
		fallbackMessage: 'Failed to fetch current epoch bribes'
	});
	#state = new CachedResource<GovernanceState>({
		key: ['governanceState'],
		read: () => readGovernanceState(),
		label: 'fetch governance state',
		fallbackMessage: 'Failed to fetch governance state'
	});
	// All staked LQTY and its offset, allocated or not, from the subgraph's
	// governanceVotingPower "total". A share of voting power is a share of
	// this, as upstream has it. The subgraph having no total keeps the last.
	#totalStake = new CachedResource<{ lqty: bigint; offset: bigint } | null>({
		key: ['governanceTotalStake'],
		read: async (previous) => (await fetchTotalStake()) ?? previous,
		label: 'fetch total staked LQTY',
		fallbackMessage: 'Failed to fetch total staked LQTY'
	});
	// A stake from before a failed read may no longer be true, and votes are
	// sized from it: a failure leaves none (dropOnFailure). The initiatives it
	// asks about are the ones listed when it is read.
	#user = new CachedResource<GovernanceUserState, Address>({
		key: ['governanceUserState'],
		argKey: (account) => account.toLowerCase(),
		read: (_previous, account) =>
			readGovernanceUserState(
				account,
				this.initiatives.map((i) => i.address)
			),
		label: 'fetch user state',
		fallbackMessage: 'Failed to fetch user state',
		dropOnFailure: true
	});

	initiatives = $derived(this.#initiatives.current ?? []);
	initiativeStates = $derived(this.#states.current ?? {});
	initiativeVoteTotals = $derived(this.#voteTotals.current ?? {});
	initiativeBribes = $derived(this.#bribes.current ?? {});
	governanceState = $derived(this.#state.current);
	userState = $derived(this.#user.current);
	totalStake = $derived(this.#totalStake.current);

	// Loading states
	initiativesLoading = $derived(this.#initiatives.loading);

	// Errors
	initiativesError = $derived(this.#initiatives.error);
	statesError = $derived(this.#state.error);
	userStateError = $derived(this.#user.error);

	// Latest-wins guard for refresh() as a whole. Each CachedResource shows the read it
	// was last given, and refresh() awaits several rounds of them before it
	// reaches fetchUserState: a slow refresh(A) would give the user state its
	// account *after* a later refresh(B) did, and show A's. The guard is claimed
	// up front, so the late refresh(A) is recognised as stale before it gets
	// there.
	#refreshGuard = createSequenceGuard();

	// A shared reactive clock so time-linear voting power (lqty * t - offset)
	// ticks between store refreshes, and so the share ratio below divides two
	// values measured at the SAME instant (previously each read Date.now()
	// independently). Advanced by startClock(); wired from the root layout.
	nowSec = $state(Math.floor(Date.now() / 1000));

	// Voting or cutoff, by the live clock
	period = $derived<GovernancePeriod | null>(
		this.governanceState ? governancePeriodAt(this.governanceState.epochStart, this.nowSec) : null
	);

	// The user's share of all staked voting power, or null while either side
	// is unknown. It divided by the counted votes, which leave out every
	// staker who hasn't voted: every share read about a third too high, and
	// a non-voter's could pass 100%.
	userVotingPowerShare = $derived.by((): number | null => {
		return this.userState ? this.votingPowerShareOf(this.userState) : null;
	});

	/**
	 * The same share for any account's stake (the account page shows one that
	 * isn't the connected wallet's), by the same clock
	 */
	votingPowerShareOf(state: GovernanceUserState): number | null {
		if (!this.totalStake) return null;
		return votingPowerShare(state, this.totalStake, BigInt(this.nowSec));
	}

	/**
	 * What unstaking `amount` would do to the connected account's votes, from
	 * what the store holds (the flow decides again from the chain when it
	 * runs): 'none' when no vote is touched or the amount isn't one the stake
	 * can pay, 'reset' when every vote is cleared, 'recast' when they are
	 * cleared and cast again on the initiatives still open, and 'unknown'
	 * when those initiatives' states haven't loaded.
	 */
	unstakeVoteEffect(amount: bigint): 'none' | 'reset' | 'recast' | 'unknown' {
		const state = this.userState;
		if (!state || amount === 0n || amount > state.stakedLQTY) return 'none';
		return unstakeVoteEffectOf(state, this.initiativeStates, amount);
	}

	/**
	 * Start the clock that advances `nowSec` each second, so voting power and
	 * the epoch countdown tick live. Returns a cleanup that stops it.
	 */
	startClock(): () => void {
		const tick = () => (this.nowSec = Math.floor(Date.now() / 1000));
		tick();
		// Not while the tab is hidden; at once on its return
		return poll(tick, CLOCK_TICK_MS);
	}

	// Fetch all initiatives with their metadata, as the account sees them
	async fetchInitiatives(account?: Address): Promise<void> {
		await this.#initiatives.fetch(account ?? null);
	}

	// Fetch all staked LQTY from the subgraph. A failure keeps the last total.
	async fetchTotalStake(): Promise<void> {
		await this.#totalStake.fetch();
	}

	// Fetch governance state from contract
	async fetchGovernanceState(): Promise<void> {
		await this.#state.fetch();
	}

	// Fetch initiative states from contract
	async fetchInitiativeStates(initiatives: Address[]): Promise<void> {
		if (initiatives.length === 0) return;
		await this.#states.fetch(initiatives);
	}

	// Fetch initiative vote totals from contract
	async fetchInitiativeVoteTotals(initiatives: Address[]): Promise<void> {
		if (initiatives.length === 0) return;
		await this.#voteTotals.fetch(initiatives);
	}

	// Fetch current epoch bribes for bribe initiatives
	async fetchCurrentEpochBribes(): Promise<void> {
		if (!this.governanceState) return;

		const initiatives = this.initiatives.filter((i) => i.isBribeInitiative);
		if (initiatives.length === 0) return;

		await this.#bribes.fetch({ initiatives, epoch: this.governanceState.epoch });
	}

	// Fetch user's governance state. Another account's is not shown while this
	// one's loads: the stake page showed the previous account's stake, and the
	// vote form sized this account's votes from it (a revert if that stake was
	// larger, a vote for less than intended if it was smaller).
	async fetchUserState(account: Address): Promise<void> {
		await this.#user.fetch(account);
	}

	// Full refresh of all governance data
	async refresh(account?: Address): Promise<void> {
		const token = this.#refreshGuard.next();

		await Promise.all([
			this.fetchInitiatives(account),
			this.fetchGovernanceState(),
			this.fetchTotalStake()
		]);
		if (!this.#refreshGuard.isCurrent(token)) return;

		const addresses = this.initiatives.map((i) => i.address);

		await Promise.all([
			this.fetchInitiativeStates(addresses),
			this.fetchInitiativeVoteTotals(addresses),
			this.fetchCurrentEpochBribes()
		]);
		if (!this.#refreshGuard.isCurrent(token)) return;

		if (account) {
			await this.fetchUserState(account);
		}
	}

	// Get initiatives with all data combined
	getInitiativesWithData() {
		return this.initiatives.map((initiative) => ({
			...initiative,
			state: this.initiativeStates[initiative.address],
			voteTotals: this.initiativeVoteTotals[initiative.address],
			bribe: this.initiativeBribes[initiative.address]
		}));
	}

	// Reset user state
	resetUserState(): void {
		// Invalidate the refresh too, or a refresh already past its last guard
		// check repopulates the state this just cleared.
		this.#refreshGuard.invalidate();
		this.#user.clear();
	}
}

export const governance = new GovernanceStore();
registerAccountStore(governance, () => governance.resetUserState());

// A transaction changed the account's stake, votes or claimable rewards: read
// the governance data again if it was read
onInvalidate('stake', () =>
	governance.governanceState !== null ? governance.refresh(wallet.address) : undefined
);
