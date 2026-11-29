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
import { everyBlock, onInvalidate, Web3Query, Web3Sequence } from '#lib/query/index.js';
import { registerAccountStore } from './accountStores.js';
import { wallet } from './wallet.svelte.js';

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

// What a step does with a read that failed: the store shows its failure
const ignore = () => undefined;

class GovernanceStore {
	// What each read holds. Each is a Web3Query: the account's initiatives and
	// user state are keyed by the account, the other lists by what they were
	// read for, so a read that lands for something no longer asked for is kept
	// under its own key and never shown as the current one's.
	#initiatives = new Web3Query<Initiative[], Address | null>({
		key: ['governanceInitiatives'],
		argKey: (account) => account?.toLowerCase() ?? '',
		read: (_previous, account) => readVisibleInitiatives(account),
		label: 'fetch initiatives'
	});
	#states = new Web3Query<Record<Address, InitiativeState>, Address[]>({
		key: ['governanceInitiativeStates'],
		argKey: (addresses) => addresses.join(),
		read: (_previous, addresses) => readInitiativeStates(addresses),
		label: 'fetch initiative states'
	});
	#voteTotals = new Web3Query<Record<Address, InitiativeVoteTotals>, Address[]>({
		key: ['governanceVoteTotals'],
		argKey: (addresses) => addresses.join(),
		read: (_previous, addresses) => readInitiativeVoteTotals(addresses),
		label: 'fetch initiative vote totals'
	});
	#bribes = new Web3Query<
		Record<Address, InitiativeBribe>,
		{ initiatives: Initiative[]; epoch: bigint }
	>({
		key: ['governanceBribes'],
		argKey: ({ initiatives, epoch }) => `${epoch}:${initiatives.map((i) => i.address).join()}`,
		read: (_previous, { initiatives, epoch }) => readCurrentEpochBribes(initiatives, epoch),
		label: 'fetch current epoch bribes'
	});
	#state = new Web3Query<GovernanceState>({
		key: ['governanceState'],
		read: () => readGovernanceState(),
		label: 'fetch governance state'
	});
	// All staked LQTY and its offset, allocated or not, from the subgraph's
	// governanceVotingPower "total". A share of voting power is a share of
	// this, as upstream has it. The subgraph having no total keeps the last.
	#totalStake = new Web3Query<{ lqty: bigint; offset: bigint } | null>({
		key: ['governanceTotalStake'],
		read: async (previous) => (await fetchTotalStake()) ?? previous,
		label: 'fetch total staked LQTY'
	});
	// A stake from before a failed read may no longer be true, and votes are
	// sized from it: a failure leaves none (dropOnFailure). The initiatives it
	// asks about are the ones listed when it is read.
	#user = new Web3Query<GovernanceUserState, Address>({
		key: ['governanceUserState'],
		argKey: (account) => account.toLowerCase(),
		read: (_previous, account) =>
			readGovernanceUserState(
				account,
				this.initiatives.map((i) => i.address)
			),
		label: 'fetch user state',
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

	// refresh() as a whole. Each Web3Query shows the read it was last given,
	// and refresh() awaits several rounds of them before it reaches the user
	// state: a slow refresh(A) would give the user state its account *after* a
	// later refresh(B) did, and show A's. Overtaken, it asks nothing more.
	#refreshes = new Web3Sequence();

	constructor() {
		// A transaction changed the account's stake, votes or claimable
		// rewards: read the governance data again if it was read
		onInvalidate('stake', () =>
			this.governanceState !== null ? this.#refreshRun(wallet.address) : undefined
		);
	}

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
	 * Start the clock that advances `nowSec` once a block, as the chain's own
	 * time moves, so voting power, the period and the epoch countdown follow
	 * it. On the block clock's beat: paused on a hidden tab, where a clock
	 * past the epoch's end would read the chain each block. Returns the stop.
	 */
	startClock(): () => void {
		const tick = () => (this.nowSec = Math.floor(Date.now() / 1000));
		tick();
		return everyBlock(tick);
	}

	/** Read the governance state again, without waiting (its alert's Retry) */
	refreshState(): void {
		this.#state.refresh();
	}

	/** The governance state as it is now: rejects when it can't be read */
	freshState(): Promise<GovernanceState> {
		return this.#state.freshValue();
	}

	/** Read all staked LQTY unless it is held, without waiting, for a page that shows a share of it */
	ensureTotalStakeLoaded(): void {
		this.#totalStake.ensureLoaded();
	}

	// Another account's is not shown while this one's loads: the stake page
	// showed the previous account's stake, and the vote form sized this
	// account's votes from it (a revert if that stake was larger, a vote for
	// less than intended if it was smaller).
	/** Read the account's stake and votes again, without waiting */
	refreshUserState(account: Address): void {
		this.#user.refresh(account);
	}

	/** Read all the governance data again, as the account sees it, without waiting */
	refresh(account?: Address): void {
		void this.#refreshRun(account);
	}

	// The refresh, for a transaction that waits on what it reads. Each step
	// asks with what the one before brought; a read that fails leaves what is
	// shown standing, and the steps after it ask with that
	#refreshRun(account?: Address): Promise<void> {
		return this.#refreshes.run(async (step) => {
			const [initiatives, state] = await step(
				Promise.all([
					this.#initiatives.freshValue(account ?? null).catch(() => this.initiatives),
					this.#state.freshValue().catch(() => this.governanceState),
					this.#totalStake.freshValue().catch(ignore)
				])
			);

			const addresses = initiatives.map((i) => i.address);
			const bribeInitiatives = initiatives.filter((i) => i.isBribeInitiative);
			await step(
				Promise.all([
					addresses.length > 0 ? this.#states.freshValue(addresses).catch(ignore) : undefined,
					addresses.length > 0 ? this.#voteTotals.freshValue(addresses).catch(ignore) : undefined,
					state && bribeInitiatives.length > 0
						? this.#bribes
								.freshValue({ initiatives: bribeInitiatives, epoch: state.epoch })
								.catch(ignore)
						: undefined
				])
			);

			if (account) await step(this.#user.freshValue(account).catch(ignore));
		});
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
		// Stop the refresh too, or one between its steps asks for the state this
		// just cleared
		this.#refreshes.stop();
		this.#user.forget();
	}
}

export const governance = new GovernanceStore();
registerAccountStore(governance, () => governance.resetUserState());
