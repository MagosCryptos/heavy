import { graphQuery } from '#lib/graphql/client.js';
import {
	GOVERNANCE_GLOBAL_DATA,
	GOVERNANCE_INITIATIVES_REGISTERED,
	USER_ALLOCATION_HISTORY,
	TOTAL_ALLOCATION_HISTORY,
	type GovernanceGlobalDataResponse,
	type GovernanceInitiativesRegisteredResponse,
	type UserAllocationHistoryResponse,
	type TotalAllocationHistoryResponse
} from '#lib/graphql/queries/governance.js';
import type {
	Address,
	Initiative,
	InitiativeState,
	InitiativeVoteTotals,
	InitiativeBribe,
	GovernancePeriod,
	GovernanceState,
	GovernanceUserState,
	UserAllocation,
	KnownInitiative
} from '#lib/types/index.js';
import { KNOWN_INITIATIVES_URL, LIQUITY_GOVERNANCE_URL } from '#lib/web3/env.js';
import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';
import { requireResults } from '#lib/web3/results.js';
import { governancePeriodAt, initiativeStatusFromNumber } from '#lib/governance/index.js';
import { fetchApiInitiatives } from '#lib/governance/api.js';
import { expectArray, expectRecord, fetchJson } from '#lib/utils/fetchJson.js';
import { httpsUrl } from '#lib/utils/safeUrl.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { readContract, readContracts } from '@wagmi/core';
import { erc20Abi } from 'viem';
import type { Abi } from 'viem';
import { BribeInitiative } from '#lib/abi/index.js';

// Constants
export const EPOCH_DURATION = 604800n; // 7 days in seconds

// Precision of the voting-power share: shown to 4 decimals of a percent
const SHARE_SCALE = 10n ** 12n;

// Calculate voting power: votingPower(t) = lqty * t - offset
export function votingPower(
	stakedLQTY: bigint,
	offset: bigint,
	timestampInSeconds: bigint
): bigint {
	return stakedLQTY * timestampInSeconds - offset;
}

class GovernanceStore {
	// State
	initiatives = $state<Initiative[]>([]);
	initiativeStates = $state<Record<Address, InitiativeState>>({});
	initiativeVoteTotals = $state<Record<Address, InitiativeVoteTotals>>({});
	initiativeBribes = $state<Record<Address, InitiativeBribe>>({});
	governanceState = $state<GovernanceState | null>(null);
	userState = $state<GovernanceUserState | null>(null);

	// All staked LQTY and its offset, allocated or not, from the subgraph's
	// governanceVotingPower "total". A share of voting power is a share of
	// this, as upstream has it.
	totalStake = $state<{ lqty: bigint; offset: bigint } | null>(null);

	// Loading states
	initiativesLoading = $state(false);
	statesLoading = $state(false);
	userStateLoading = $state(false);

	// Latest-wins guard for account-scoped user state, so a slow fetch for a
	// previous wallet can't overwrite the newly-connected wallet's allocations.
	#userGuard = createSequenceGuard();

	// The account userState belongs to, lowercased
	#userAccount: string | null = null;

	// Latest-wins guard for the initiative list. Which initiatives are
	// visible depends on the account (ones it voted on stay listed), so a
	// slow fetch for the previous account mustn't land over the current one.
	#initiativesGuard = createSequenceGuard();

	// Latest-wins guard for refresh() as a whole. The inner #userGuard is not
	// enough on its own: refresh() awaits several rounds of requests before it
	// reaches fetchUserState, so a slow refresh(A) can call it *after* a later
	// refresh(B) already finished — taking a fresh #userGuard token and winning
	// precisely because it started last. The outer guard is claimed up front,
	// so the late refresh(A) is recognised as stale before it gets there.
	#refreshGuard = createSequenceGuard();

	// Errors
	initiativesError = $state<Error | null>(null);
	statesError = $state<Error | null>(null);
	userStateError = $state<Error | null>(null);

	// A shared reactive clock so time-linear voting power (lqty * t - offset)
	// ticks between store refreshes, and so the share ratio below divides two
	// values measured at the SAME instant (previously each read Date.now()
	// independently). Advanced by startClock(); wired from the root layout.
	nowSec = $state(Math.floor(Date.now() / 1000));

	// Voting or cutoff, by the live clock
	period = $derived<GovernancePeriod | null>(
		this.governanceState ? governancePeriodAt(this.governanceState.epochStart, this.nowSec) : null
	);

	// Derived values
	totalStakedVotingPower = $derived(
		this.totalStake
			? votingPower(this.totalStake.lqty, this.totalStake.offset, BigInt(this.nowSec))
			: null
	);

	userVotingPower = $derived(
		this.userState
			? votingPower(this.userState.stakedLQTY, this.userState.stakedOffset, BigInt(this.nowSec))
			: 0n
	);

	// The user's share of all staked voting power, or null while either side
	// is unknown. It divided by the counted votes, which leave out every
	// staker who hasn't voted: every share read about a third too high, and
	// a non-voter's could pass 100%.
	userVotingPowerShare = $derived.by((): number | null => {
		const total = this.totalStakedVotingPower;
		if (!this.userState || total === null || total <= 0n) return null;
		return Number((this.userVotingPower * SHARE_SCALE) / total) / Number(SHARE_SCALE);
	});

	/**
	 * Start a 1s clock that advances `nowSec` so voting power ticks live.
	 * Returns a cleanup that stops it. No-op on the server.
	 */
	startClock(intervalMs = 1000): () => void {
		if (typeof window === 'undefined') return () => {};
		this.nowSec = Math.floor(Date.now() / 1000);
		const interval = setInterval(() => {
			this.nowSec = Math.floor(Date.now() / 1000);
		}, intervalMs);
		return () => clearInterval(interval);
	}

	// Fetch known initiatives from external URL
	async fetchKnownInitiatives(): Promise<Record<string, KnownInitiative>> {
		if (!KNOWN_INITIATIVES_URL) return {};

		try {
			const data = await fetchJson(KNOWN_INITIATIVES_URL, { validate: expectRecord });

			const knownInitiatives: Record<string, KnownInitiative> = {};
			for (const [address, info] of Object.entries(data)) {
				const typedInfo = info as { name: string; group?: string; url?: string };
				knownInitiatives[address.toLowerCase()] = {
					address: address as Address,
					name: typedInfo.name,
					group: typedInfo.group,
					// It becomes a link, so https: only
					url: httpsUrl(typedInfo.url)
				};
			}
			return knownInitiatives;
		} catch (error) {
			console.error('Failed to fetch known initiatives:', error);
			return {};
		}
	}

	// Fetch initiative addresses with their registration flag
	async fetchInitiativeAddresses(): Promise<Array<{ address: Address; registered: boolean }>> {
		// Try governance API first (curated list: everything it lists is registered)
		if (LIQUITY_GOVERNANCE_URL) {
			try {
				const data = await fetchApiInitiatives();
				return Object.keys(data).map((address) => ({
					address: address as Address,
					registered: true
				}));
			} catch (error) {
				console.error('Failed to fetch from governance API:', error);
			}
		}

		// Fall back to subgraph, with registration flags
		try {
			const data = await graphQuery<GovernanceInitiativesRegisteredResponse>(
				GOVERNANCE_INITIATIVES_REGISTERED
			);
			return data.governanceInitiatives.map((i) => ({
				address: i.id as Address,
				registered: i.registered
			}));
		} catch (error) {
			// Older subgraph deployments predate the `registered` field — fall
			// back to the id-only query and treat everything as registered
			// (fail open to visible) rather than hiding all initiatives
			console.error('Failed to fetch registration flags from subgraph:', error);
		}

		try {
			const data = await graphQuery<GovernanceGlobalDataResponse>(GOVERNANCE_GLOBAL_DATA);
			return data.governanceInitiatives.map((i) => ({
				address: i.id as Address,
				registered: true
			}));
		} catch (error) {
			console.error('Failed to fetch from subgraph:', error);
			return [];
		}
	}

	// Initiatives the user has ever allocated to (lowercased): these stay
	// visible even when unregistered so the votes can still be cleared
	async fetchUserVotedInitiatives(account: Address): Promise<Set<string>> {
		const history = await this.fetchUserAllocationHistory(account);
		return new Set(history.map((a) => a.initiative.toLowerCase()));
	}

	// Check if an initiative is a bribe initiative
	async checkBribeInitiatives(
		initiatives: Address[]
	): Promise<Record<Address, { isBribeInitiative: boolean; bribeToken?: Address }>> {
		const results: Record<Address, { isBribeInitiative: boolean; bribeToken?: Address }> = {};

		// Try governance API first
		if (LIQUITY_GOVERNANCE_URL) {
			try {
				const data = await fetchApiInitiatives();

				for (const address of initiatives) {
					const info = data[address.toLowerCase()];
					if (info) {
						results[address] = {
							isBribeInitiative: info.isBribeInitiative ?? false,
							bribeToken: info.bribeToken as Address | undefined
						};
					} else {
						results[address] = { isBribeInitiative: false };
					}
				}
				return results;
			} catch (error) {
				console.error('Failed to fetch from governance API:', error);
			}
		}

		// Fall back to multicall
		try {
			const contracts = initiatives.map((address) => ({
				abi: BribeInitiative,
				address,
				functionName: 'bribeToken' as const
			}));

			const bribeTokenResults = await readContracts(wagmiConfig, {
				contracts,
				allowFailure: true
			});

			for (let i = 0; i < initiatives.length; i++) {
				const address = initiatives[i]!;
				const result = bribeTokenResults[i];

				if (result.status === 'success' && result.result) {
					results[address] = {
						isBribeInitiative: true,
						bribeToken: result.result as Address
					};
				} else {
					results[address] = { isBribeInitiative: false };
				}
			}
		} catch (error) {
			console.error('Failed to check bribe initiatives:', error);
			for (const address of initiatives) {
				results[address] = { isBribeInitiative: false };
			}
		}

		return results;
	}

	// Fetch all initiatives with their metadata. Visible initiatives are the
	// registered ones plus any the user has voted on (upstream
	// useVisibleInitiatives) — an unregistered initiative with the user's
	// votes must stay visible so those votes can be cleared.
	async fetchInitiatives(account?: Address): Promise<void> {
		const token = this.#initiativesGuard.next();
		this.initiativesLoading = true;
		this.initiativesError = null;

		try {
			const [initiativeAddresses, knownInitiatives, userVoted] = await Promise.all([
				this.fetchInitiativeAddresses(),
				this.fetchKnownInitiatives(),
				account ? this.fetchUserVotedInitiatives(account) : Promise.resolve(new Set<string>())
			]);

			const visible = initiativeAddresses.filter(
				(i) => i.registered || userVoted.has(i.address.toLowerCase())
			);

			const bribeInfo = await this.checkBribeInitiatives(visible.map((i) => i.address));

			if (!this.#initiativesGuard.isCurrent(token)) return;
			this.initiatives = visible.map(({ address, registered }) => {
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
		} catch (error) {
			if (!this.#initiativesGuard.isCurrent(token)) return;
			this.initiativesError =
				error instanceof Error ? error : new Error('Failed to fetch initiatives');
		} finally {
			if (this.#initiativesGuard.isCurrent(token)) this.initiativesLoading = false;
		}
	}

	// Fetch all staked LQTY from the subgraph. A failure keeps the last total.
	async fetchTotalStake(): Promise<void> {
		try {
			const data = await graphQuery<GovernanceGlobalDataResponse>(GOVERNANCE_GLOBAL_DATA);
			const total = data.governanceVotingPower;
			if (!total) return;
			this.totalStake = {
				lqty: BigInt(total.allocatedLQTY) + BigInt(total.unallocatedLQTY),
				offset: BigInt(total.allocatedOffset) + BigInt(total.unallocatedOffset)
			};
		} catch (error) {
			console.error('Failed to fetch total staked LQTY:', error);
		}
	}

	// Fetch governance state from contract
	async fetchGovernanceState(): Promise<void> {
		this.statesLoading = true;
		this.statesError = null;

		try {
			const Governance = getProtocolContract('Governance');

			// A failed read throws here. It used to become epoch 0 in the
			// voting period with no counted votes, which switched the cutoff
			// guard off.
			const [epoch, epochStart, globalState] = requireResults(
				await readContracts(wagmiConfig, {
					contracts: [
						{ ...Governance, functionName: 'epoch' },
						{ ...Governance, functionName: 'epochStart' },
						{ ...Governance, functionName: 'globalState' }
					]
				}),
				'governance state'
			);

			this.governanceState = {
				epoch,
				epochStart,
				epochEnd: epochStart + EPOCH_DURATION,
				countedVoteLQTY: globalState[0],
				countedVoteOffset: globalState[1]
			};
		} catch (error) {
			this.statesError =
				error instanceof Error ? error : new Error('Failed to fetch governance state');
		} finally {
			this.statesLoading = false;
		}
	}

	// Fetch initiative states from contract
	async fetchInitiativeStates(initiatives: Address[]): Promise<void> {
		if (initiatives.length === 0) return;

		try {
			const Governance = getProtocolContract('Governance');

			const contracts = initiatives.map((address) => ({
				...Governance,
				functionName: 'getInitiativeState' as const,
				args: [address] as const
			}));

			const results = await readContracts(wagmiConfig, {
				contracts,
				allowFailure: true
			});

			const states: Record<Address, InitiativeState> = {};

			for (let i = 0; i < initiatives.length; i++) {
				const address = initiatives[i]!;
				const result = results[i];

				if (result.status === 'success' && result.result) {
					const [status, lastEpochClaim, claimableAmount] = result.result as [
						number,
						bigint,
						bigint
					];
					states[address] = {
						address,
						status: initiativeStatusFromNumber(status),
						lastEpochClaim,
						claimableAmount
					};
				}
			}

			this.initiativeStates = states;
		} catch (error) {
			console.error('Failed to fetch initiative states:', error);
		}
	}

	// Fetch initiative vote totals from contract
	async fetchInitiativeVoteTotals(initiatives: Address[]): Promise<void> {
		if (initiatives.length === 0) return;

		try {
			const Governance = getProtocolContract('Governance');

			const contracts = initiatives.map((address) => ({
				...Governance,
				functionName: 'initiativeStates' as const,
				args: [address] as const
			}));

			const results = await readContracts(wagmiConfig, {
				contracts,
				allowFailure: true
			});

			const totals: Record<Address, InitiativeVoteTotals> = {};

			for (let i = 0; i < initiatives.length; i++) {
				const address = initiatives[i]!;
				const result = results[i];

				if (result?.status === 'success' && result.result) {
					const data = result.result as unknown as [bigint, bigint, bigint, bigint, bigint];
					const [voteLQTY, voteOffset, vetoLQTY, vetoOffset] = data;
					totals[address] = {
						address,
						voteLQTY,
						voteOffset,
						vetoLQTY,
						vetoOffset
					};
				}
			}

			this.initiativeVoteTotals = totals;
		} catch (error) {
			console.error('Failed to fetch initiative vote totals:', error);
		}
	}

	// Fetch current epoch bribes for bribe initiatives
	async fetchCurrentEpochBribes(): Promise<void> {
		if (!this.governanceState) return;

		const bribeInitiatives = this.initiatives.filter((i) => i.isBribeInitiative);
		if (bribeInitiatives.length === 0) return;

		try {
			const epoch = this.governanceState.epoch;

			// Get bribe amounts
			const bribeResults = await readContracts(wagmiConfig, {
				contracts: bribeInitiatives.map(({ address }) => ({
					abi: BribeInitiative,
					address,
					functionName: 'bribeByEpoch',
					args: [epoch]
				})),
				allowFailure: true
			});

			// Get token symbols
			const tokenSymbolContracts = bribeInitiatives
				.filter((i) => i.bribeToken)
				.map(({ bribeToken }) => ({
					abi: erc20Abi,
					address: bribeToken!,
					functionName: 'symbol' as const
				}));

			const symbolResults =
				tokenSymbolContracts.length > 0
					? await readContracts(wagmiConfig, {
							contracts: tokenSymbolContracts,
							allowFailure: true
						})
					: [];

			// Build symbol map
			const symbolMap: Record<string, string> = {};
			let symbolIndex = 0;
			for (const initiative of bribeInitiatives) {
				if (initiative.bribeToken) {
					const result = symbolResults[symbolIndex];
					if (result?.status === 'success') {
						symbolMap[initiative.bribeToken.toLowerCase()] = result.result as string;
					}
					symbolIndex++;
				}
			}

			const bribes: Record<Address, InitiativeBribe> = {};

			for (let i = 0; i < bribeInitiatives.length; i++) {
				const initiative = bribeInitiatives[i]!;
				const result = bribeResults[i];

				if (result?.status === 'success' && result.result) {
					const data = result.result as unknown as [bigint, bigint, bigint];
					const [remainingBold, remainingBribeToken] = data;

					bribes[initiative.address] = {
						address: initiative.address,
						boldAmount: remainingBold,
						tokenAmount: remainingBribeToken,
						tokenAddress: initiative.bribeToken,
						tokenSymbol: initiative.bribeToken
							? (symbolMap[initiative.bribeToken.toLowerCase()] ?? 'Unknown')
							: undefined
					};
				}
			}

			this.initiativeBribes = bribes;
		} catch (error) {
			console.error('Failed to fetch current epoch bribes:', error);
		}
	}

	// Fetch user's governance state
	async fetchUserState(account: Address): Promise<void> {
		// Drop another account's state now, not when this one's arrives. In
		// between, the stake page showed the previous account's stake, and the
		// vote form sized this account's votes from it: a revert if that stake
		// was larger, a vote for less than intended if it was smaller.
		const key = account.toLowerCase();
		if (this.#userAccount !== key) {
			this.#userAccount = key;
			this.userState = null;
		}

		const token = this.#userGuard.next();
		this.userStateLoading = true;
		this.userStateError = null;

		try {
			const Governance = getProtocolContract('Governance');
			const initiatives = this.initiatives.map((i) => i.address);

			// Fetch user state
			const userStateResult = await readContract(wagmiConfig, {
				...Governance,
				functionName: 'userStates',
				args: [account]
			});

			const [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset] =
				userStateResult as [bigint, bigint, bigint, bigint];

			// Fetch allocations for each initiative. A failed read throws: an
			// allocation left out looks unallocated, and a vote sized from
			// that leaves it out of the reset list.
			const allocationResults = requireResults(
				await readContracts(wagmiConfig, {
					// abi widened to break viem's excessively deep type instantiation
					// over the mapped spread; results are cast explicitly below
					contracts: initiatives.map((address) => ({
						address: Governance.address,
						abi: Governance.abi as Abi,
						functionName: 'lqtyAllocatedByUserToInitiative',
						args: [account, address]
					})),
					allowFailure: true
				}),
				'vote allocations'
			);

			const allocations: UserAllocation[] = [];

			for (let i = 0; i < initiatives.length; i++) {
				const initiative = initiatives[i]!;
				const result = allocationResults[i];

				if (result) {
					const [voteLQTY, voteOffset, vetoLQTY, vetoOffset] = result as [
						bigint,
						bigint,
						bigint,
						bigint
					];

					if (voteLQTY > 0n || vetoLQTY > 0n) {
						allocations.push({
							initiative,
							voteLQTY,
							voteOffset,
							vetoLQTY,
							vetoOffset
						});
					}
				}
			}

			if (!this.#userGuard.isCurrent(token)) return;
			this.userState = {
				unallocatedLQTY,
				unallocatedOffset,
				allocatedLQTY,
				allocatedOffset,
				stakedLQTY: allocatedLQTY + unallocatedLQTY,
				stakedOffset: allocatedOffset + unallocatedOffset,
				allocations
			};
		} catch (error) {
			if (!this.#userGuard.isCurrent(token)) return;
			// A stake from before the failure may no longer be true, and votes
			// are sized from it
			this.userState = null;
			this.userStateError =
				error instanceof Error ? error : new Error('Failed to fetch user state');
		} finally {
			if (this.#userGuard.isCurrent(token)) this.userStateLoading = false;
		}
	}

	// Fetch user's allocation history from subgraph
	async fetchUserAllocationHistory(account: Address): Promise<
		Array<{
			epoch: number;
			initiative: Address;
			voteLQTY: bigint;
			vetoLQTY: bigint;
			voteOffset: bigint;
			vetoOffset: bigint;
		}>
	> {
		// Try governance API first
		if (LIQUITY_GOVERNANCE_URL) {
			try {
				const data = await fetchJson(
					`${LIQUITY_GOVERNANCE_URL}/allocation/user/${account.toLowerCase()}.json`,
					{ validate: expectArray }
				);

				return data
					.map((a: any) => ({
						epoch: a.epoch,
						initiative: a.initiative as Address,
						voteLQTY: BigInt(a.voteLQTY),
						vetoLQTY: BigInt(a.vetoLQTY),
						voteOffset: BigInt(a.voteOffset),
						vetoOffset: BigInt(a.vetoOffset)
					}))
					.sort((a: any, b: any) => b.epoch - a.epoch);
			} catch (error) {
				console.error('Failed to fetch from governance API:', error);
			}
		}

		// Fall back to subgraph
		try {
			const data = await graphQuery<UserAllocationHistoryResponse>(USER_ALLOCATION_HISTORY, {
				user: account.toLowerCase()
			});

			return data.governanceAllocations.map((a) => ({
				epoch: a.epoch,
				initiative: a.initiative.id as Address,
				voteLQTY: BigInt(a.voteLQTY),
				vetoLQTY: BigInt(a.vetoLQTY),
				voteOffset: BigInt(a.voteOffset),
				vetoOffset: BigInt(a.vetoOffset)
			}));
		} catch (error) {
			console.error('Failed to fetch user allocation history:', error);
			return [];
		}
	}

	// Fetch initiative's total allocation history from subgraph
	async fetchTotalAllocationHistory(initiative: Address): Promise<
		Array<{
			epoch: number;
			voteLQTY: bigint;
			vetoLQTY: bigint;
			voteOffset: bigint;
			vetoOffset: bigint;
		}>
	> {
		// Try governance API first
		if (LIQUITY_GOVERNANCE_URL) {
			try {
				const data = await fetchJson(
					`${LIQUITY_GOVERNANCE_URL}/allocation/total/${initiative.toLowerCase()}.json`,
					{ validate: expectArray }
				);

				return data
					.map((a: any) => ({
						epoch: a.epoch,
						voteLQTY: BigInt(a.voteLQTY),
						vetoLQTY: BigInt(a.vetoLQTY),
						voteOffset: BigInt(a.voteOffset),
						vetoOffset: BigInt(a.vetoOffset)
					}))
					.sort((a: any, b: any) => b.epoch - a.epoch);
			} catch (error) {
				console.error('Failed to fetch from governance API:', error);
			}
		}

		// Fall back to subgraph
		try {
			const data = await graphQuery<TotalAllocationHistoryResponse>(TOTAL_ALLOCATION_HISTORY, {
				initiative: initiative.toLowerCase()
			});

			return data.governanceAllocations.map((a) => ({
				epoch: a.epoch,
				voteLQTY: BigInt(a.voteLQTY),
				vetoLQTY: BigInt(a.vetoLQTY),
				voteOffset: BigInt(a.voteOffset),
				vetoOffset: BigInt(a.vetoOffset)
			}));
		} catch (error) {
			console.error('Failed to fetch total allocation history:', error);
			return [];
		}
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

	// Get user's vote for an initiative
	getUserVoteForInitiative(initiative: Address): UserAllocation | undefined {
		return this.userState?.allocations.find(
			(a) => a.initiative.toLowerCase() === initiative.toLowerCase()
		);
	}

	// Reset user state
	resetUserState(): void {
		// Invalidate the refresh too, or a refresh already past its last guard
		// check repopulates the state this just cleared.
		this.#refreshGuard.invalidate();
		this.#userGuard.invalidate();
		this.#userAccount = null;
		this.userState = null;
		this.userStateError = null;
		this.userStateLoading = false;
	}
}

export const governance = new GovernanceStore();
