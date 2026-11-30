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
import { everyBlock, invalidate, Web3Value } from '#lib/query/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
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

const NO_INITIATIVES: Initiative[] = [];
const NO_STATES: Record<Address, InitiativeState> = {};
const NO_VOTE_TOTALS: Record<Address, InitiativeVoteTotals> = {};
const NO_BRIBES: Record<Address, InitiativeBribe> = {};

const STATE = { key: ['governanceState'], read: () => readGovernanceState() };
// The subgraph having no total keeps the last
const TOTAL_STAKE = {
	key: ['governanceTotalStake'],
	read: async (previous: { lqty: bigint; offset: bigint } | null) =>
		(await fetchTotalStake()) ?? previous
};

class GovernanceStore {
	// What each read holds. Each is a Web3Value, read while a page shows it and
	// after a transaction that changes the stake. Those read for something
	// name it in their key: the account, or the initiatives listed. So a read
	// that lands for something no longer shown stays under its own key and is
	// never this one's, and the ones read for the initiatives wait for the
	// list, with no order of reads written here.
	#initiatives = new Web3Value<Initiative[]>({
		label: 'fetch initiatives',
		source: () => {
			const account = wallet.address ?? null;
			return {
				key: ['governanceInitiatives', account?.toLowerCase() ?? ''],
				read: () => readVisibleInitiatives(account)
			};
		},
		invalidatedBy: 'stake'
	});
	#states = new Web3Value<Record<Address, InitiativeState>>({
		label: 'fetch initiative states',
		source: () => {
			const addresses = this.initiatives.map((i) => i.address);
			return addresses.length > 0
				? {
						key: ['governanceInitiativeStates', addresses],
						read: () => readInitiativeStates(addresses)
					}
				: null;
		},
		invalidatedBy: 'stake'
	});
	#voteTotals = new Web3Value<Record<Address, InitiativeVoteTotals>>({
		label: 'fetch initiative vote totals',
		source: () => {
			const addresses = this.initiatives.map((i) => i.address);
			return addresses.length > 0
				? {
						key: ['governanceVoteTotals', addresses],
						read: () => readInitiativeVoteTotals(addresses)
					}
				: null;
		},
		invalidatedBy: 'stake'
	});
	// The epoch's bribes on the initiatives that take them: read once both the
	// list and the epoch are known, and again for a new epoch
	#bribes = new Web3Value<Record<Address, InitiativeBribe>>({
		label: 'fetch current epoch bribes',
		source: () => {
			const epoch = this.governanceState?.epoch;
			const initiatives = this.initiatives.filter((i) => i.isBribeInitiative);
			return epoch !== undefined && initiatives.length > 0
				? {
						key: ['governanceBribes', epoch, initiatives.map((i) => i.address)],
						read: () => readCurrentEpochBribes(initiatives, epoch)
					}
				: null;
		},
		invalidatedBy: 'stake'
	});
	#state = new Web3Value<GovernanceState>({
		label: 'fetch governance state',
		source: () => STATE,
		invalidatedBy: 'stake'
	});
	// A new epoch. Once the clock is past the end of the epoch held, the state
	// is read once a block (the epoch turns with a block's timestamp, and this
	// clock may run ahead of it) until the chain answers with the next one.
	// The rest is then the old epoch's, as after a transaction: initiative
	// states, vote totals, bribes, the account's allocations and what it can
	// claim. A value of its own, which names no key until then
	#rollover = new Web3Value<bigint>({
		label: 'check for a new governance epoch',
		every: BLOCK_TIME_MS,
		source: () => {
			const state = this.#state.current;
			if (!state || this.nowSec < Number(state.epochEnd)) return null;
			const { epoch } = state;
			return {
				key: ['governanceEpochAfter', epoch],
				read: async () => {
					const now = await this.#state.freshValue();
					if (now.epoch !== epoch) void invalidate(['stake']);
					return now.epoch;
				}
			};
		}
	});
	// All staked LQTY and its offset, allocated or not, from the subgraph's
	// governanceVotingPower "total". A share of voting power is a share of
	// this, as upstream has it.
	#totalStake = new Web3Value<{ lqty: bigint; offset: bigint } | null>({
		label: 'fetch total staked LQTY',
		source: () => TOTAL_STAKE,
		invalidatedBy: 'stake'
	});
	// The connected account's stake and votes, asked about the initiatives
	// listed: read once the list has landed, or failed (then about none, so
	// the stake still shows). A stake from before a failed read may no longer
	// be true, and votes are sized from it: a failure leaves none
	// (dropOnFailure).
	#user = new Web3Value<GovernanceUserState>({
		label: 'fetch user state',
		source: () => {
			const account = wallet.address;
			const listed = this.#initiatives.current ?? (this.#initiatives.error ? NO_INITIATIVES : null);
			if (!account || !listed) return null;
			const addresses = listed.map((i) => i.address);
			return {
				key: ['governanceUserState', account.toLowerCase(), addresses],
				read: () => readGovernanceUserState(account, addresses)
			};
		},
		invalidatedBy: 'stake',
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
		void this.#rollover.current;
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

	get initiativesError(): Error | null {
		return this.#initiatives.error;
	}

	get statesError(): Error | null {
		return this.#state.error;
	}

	get userStateError(): Error | null {
		return this.#user.error;
	}

	// A shared reactive clock so time-linear voting power (lqty * t - offset)
	// ticks between store refreshes, and so the share ratio below divides two
	// values measured at the SAME instant (previously each read Date.now()
	// independently). Advanced by startClock(); wired from the root layout.
	nowSec = $state(Math.floor(Date.now() / 1000));

	/** Voting or cutoff, by the live clock */
	get period(): GovernancePeriod | null {
		const state = this.governanceState;
		return state ? governancePeriodAt(state.epochStart, this.nowSec) : null;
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

export const governance = new GovernanceStore();
