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
import { readBlockTime } from '#lib/internals/web3/index.js';
import { invalidate, Web3Value, type ReaderContext } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';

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

const NO_INITIATIVES: Initiative[] = [];
const NO_STATES: Record<Address, InitiativeState> = {};
const NO_VOTE_TOTALS: Record<Address, InitiativeVoteTotals> = {};
const NO_BRIBES: Record<Address, InitiativeBribe> = {};

class Governance {
	// What each read holds. Each is a Web3Value, read while a page shows it:
	// the chain's once a block and after any transaction, the subgraph's and
	// the API's as a page comes to show them and after a transaction that
	// changes the stake. Those read for something are called with it: the
	// account, or the initiatives listed. So a read that lands for something
	// no longer shown stays its own and is never this one's, and the ones read
	// for the initiatives wait for the list, with no order of reads written here.
	#initiatives = new Web3Value({
		label: 'fetch initiatives',
		read: readVisibleInitiatives,
		of: () => [wallet.address ?? null],
		// The subgraph's and the API's: as a page comes to show them, and after
		// a transaction that changes the stake
		every: Infinity,
		invalidatedBy: 'stake'
	});
	#states = new Web3Value({
		label: 'fetch initiative states',
		read: readInitiativeStates,
		// With none listed the reader asks the chain for nothing
		of: () => [this.initiatives.map((i) => i.address)]
	});
	#voteTotals = new Web3Value({
		label: 'fetch initiative vote totals',
		read: readInitiativeVoteTotals,
		// With none listed the reader asks the chain for nothing
		of: () => [this.initiatives.map((i) => i.address)]
	});
	// The epoch's bribes on the initiatives that take them: read once both the
	// list and the epoch are known, and again for a new epoch
	#bribes = new Web3Value({
		label: 'fetch current epoch bribes',
		read: readCurrentEpochBribes,
		of: () => {
			const epoch = this.governanceState?.epoch;
			const initiatives = this.initiatives.filter((i) => i.isBribeInitiative);
			return epoch !== undefined && initiatives.length > 0 ? [initiatives, epoch] : null;
		}
	});
	// The epoch's state, read once a block. A new epoch: the values read from
	// the chain follow it by themselves, and what is read from the subgraph is
	// read again as after a transaction that changes the stake (the
	// initiatives, all staked LQTY, what the account can claim). The turn is told by the epoch read last, kept
	// here, not by the value held: the read that tells it is replaced by the
	// one it asks for, which would tell it again without end
	#epochRead: bigint | undefined;
	#state = new Web3Value({
		label: 'fetch governance state',
		read: async () => {
			const state = await readGovernanceState();
			const before = this.#epochRead;
			this.#epochRead = state.epoch;
			if (before !== undefined && before !== state.epoch) void invalidate(['stake']);
			return state;
		},
		of: () => []
	});
	// Governance tells the epoch's period, and what a stake's votes come to, by
	// the block's time. The device's clock closed the upvotes early where it ran
	// ahead, and where it ran behind left them open for a vote that reverts
	#blockTime = new Web3Value({
		label: "read the chain's time",
		read: readBlockTime,
		of: () => []
	});
	// All staked LQTY and its offset, allocated or not, from the subgraph's
	// governanceVotingPower "total". A share of voting power is a share of
	// this, as upstream has it.
	#totalStake = new Web3Value({
		label: 'fetch total staked LQTY',
		// The subgraph having no total keeps the last
		readWith: async ({ previous }: ReaderContext<{ lqty: bigint; offset: bigint } | null>) =>
			(await fetchTotalStake()) ?? previous,
		of: () => [],
		// The subgraph's: after a transaction that changes the stake
		every: Infinity,
		invalidatedBy: 'stake'
	});
	// The connected account's stake and votes, asked about the initiatives
	// listed: read once the list has landed, or failed (then about none, so
	// the stake still shows). A stake from before a failed read may no longer
	// be true, and votes are sized from it: a failure leaves none
	// (dropOnFailure).
	#user = new Web3Value({
		label: 'fetch user state',
		read: readGovernanceUserState,
		of: () => {
			const account = wallet.address;
			const listed = this.#initiatives.current ?? (this.#initiatives.error ? NO_INITIATIVES : null);
			return account && listed ? [account, listed.map((i) => i.address)] : null;
		},
		dropOnFailure: true
	});

	// Getters, not $deriveds: a page that reads one shows what it is read from
	// (Web3Value)

	get initiatives(): Initiative[] {
		return this.#initiatives.current ?? NO_INITIATIVES;
	}

	get initiativeStates(): Record<Address, InitiativeState> {
		return this.#states.current ?? NO_STATES;
	}

	get initiativeVoteTotals(): Record<Address, InitiativeVoteTotals> {
		return this.#voteTotals.current ?? NO_VOTE_TOTALS;
	}

	get initiativeBribes(): Record<Address, InitiativeBribe> {
		return this.#bribes.current ?? NO_BRIBES;
	}

	get governanceState(): GovernanceState | null {
		return this.#state.current;
	}

	get userState(): GovernanceUserState | null {
		return this.#user.current;
	}

	get totalStake(): { lqty: bigint; offset: bigint } | null {
		return this.#totalStake.current;
	}

	get initiativesLoading(): boolean {
		return this.#initiatives.loading;
	}

	/** The initiatives are being read, first or again: what a Retry of them says */
	get initiativesReading(): boolean {
		return this.#initiatives.reading;
	}

	get initiativesError(): Error | null {
		return this.#initiatives.error;
	}

	get statesError(): Error | null {
		return this.#state.error;
	}

	get userStateError(): Error | null {
		return this.#user.error;
	}

	/**
	 * The chain's time, in Unix seconds, read once a block; null before the
	 * first read. The epoch's countdown, its period and a share of the voting
	 * power (which grows with time: lqty * t - offset) all go by it, so the two
	 * sides of a share are taken at the same instant.
	 */
	get blockTime(): bigint | null {
		return this.#blockTime.current;
	}

	/** Voting or cutoff, by the chain's time; null until that and the epoch are read */
	get period(): GovernancePeriod | null {
		const { governanceState: state, blockTime } = this;
		return state && blockTime !== null ? governancePeriodAt(state.epochStart, blockTime) : null;
	}

	/**
	 * The user's share of all staked voting power, or null while either side
	 * is unknown. It divided by the counted votes, which leave out every
	 * staker who hasn't voted: every share read about a third too high, and
	 * a non-voter's could pass 100%.
	 */
	get userVotingPowerShare(): number | null {
		const state = this.userState;
		return state ? this.votingPowerShareOf(state) : null;
	}

	/**
	 * The same share for any account's stake (the account page shows one that
	 * isn't the connected wallet's), at the same time
	 */
	votingPowerShareOf(state: GovernanceUserState): number | null {
		const { totalStake, blockTime } = this;
		return totalStake && blockTime !== null ? votingPowerShare(state, totalStake, blockTime) : null;
	}

	/**
	 * What unstaking `amount` would do to the connected account's votes, from
	 * what the state object holds (the flow decides again from the chain when it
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

	/** Read the governance state again, without waiting (its alert's Retry) */
	refreshState(): void {
		this.#state.refresh();
	}

	/** Read the connected account's stake and votes again, without waiting (its alert's Retry) */
	refreshUserState(): void {
		this.#user.refresh();
	}

	/**
	 * Read all the governance data again, as the account sees it, without
	 * waiting: an alert's Retry. What is read for the list reads again by
	 * itself if the list comes back changed.
	 */
	refresh(): void {
		for (const value of [
			this.#initiatives,
			this.#state,
			this.#totalStake,
			this.#states,
			this.#voteTotals,
			this.#bribes,
			this.#user
		]) {
			value.refresh();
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
}

export const governance = new Governance();
