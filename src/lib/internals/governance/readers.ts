// What Governance, the governance API and the subgraph say: the initiatives,
// their states, votes and bribes, the epoch, the stake, and the allocation
// history. Each reader returns what it read and throws when it can't. The
// governance store keeps the results, and decides what a failure leaves
// showing (it used to hold the reads too, and was 728 lines).

import { readContracts } from '@wagmi/core';
import { erc20Abi } from 'viem';
import { graphQuery } from '#lib/internals/graphql/client.js';
import {
	GOVERNANCE_GLOBAL_DATA,
	GOVERNANCE_INITIATIVES_REGISTERED,
	USER_ALLOCATION_HISTORY,
	TOTAL_ALLOCATION_HISTORY,
	type GovernanceGlobalDataResponse,
	type GovernanceInitiativesRegisteredResponse,
	type UserAllocationHistoryResponse,
	type TotalAllocationHistoryResponse
} from '#lib/internals/graphql/queries/governance.js';
import type {
	Address,
	Initiative,
	InitiativeState,
	InitiativeVoteTotals,
	InitiativeBribe,
	GovernanceState,
	KnownInitiative
} from '#lib/types/index.js';
import { KNOWN_INITIATIVES_URL, LIQUITY_GOVERNANCE_URL } from '#lib/internals/web3/env.js';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';
import { requireResults } from '#lib/internals/web3/results.js';
import { expectArray, expectRecord, fetchJson } from '#lib/utils/fetchJson.js';
import { httpsUrl } from '#lib/utils/safeUrl.js';
import { BribeInitiative } from '#lib/internals/abi/index.js';
import { fetchApiInitiatives } from './api.js';
import {
	EPOCH_DURATION,
	initiativeStatusFromNumber
} from '#lib/internals/protocol/governanceStatus.js';

// A row of the governance API's allocation history. initiative is only in a
// user's; the numbers are decimal strings.
interface ApiAllocation {
	epoch: number;
	initiative?: string;
	voteLQTY: string;
	vetoLQTY: string;
	voteOffset: string;
	vetoOffset: string;
}

/** An account's allocation to an initiative in an epoch, from the history */
export interface UserAllocationRow {
	epoch: number;
	initiative: Address;
	voteLQTY: bigint;
	vetoLQTY: bigint;
	voteOffset: bigint;
	vetoOffset: bigint;
}

/** An initiative's total allocation in an epoch, from the history */
export interface TotalAllocationRow {
	epoch: number;
	voteLQTY: bigint;
	vetoLQTY: bigint;
	voteOffset: bigint;
	vetoOffset: bigint;
}

/** Initiatives the governance repository names, by lowercased address. Empty, not a failure, when it is unset or can't be read. */
export async function fetchKnownInitiatives(): Promise<Record<string, KnownInitiative>> {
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

/** The initiatives, each with its registration flag */
export async function fetchInitiativeAddresses(): Promise<
	Array<{ address: Address; registered: boolean }>
> {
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
		// Not "no initiatives": every source failed
		console.error('Failed to fetch from subgraph:', error);
		throw error;
	}
}

/** Which of the initiatives are bribe initiatives, and the token each bribes in */
export async function checkBribeInitiatives(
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

			if (result?.status === 'success' && result.result) {
				results[address] = {
					isBribeInitiative: true,
					bribeToken: result.result as Address
				};
			} else {
				results[address] = { isBribeInitiative: false };
			}
		}
	} catch (error) {
		// Not "none is a bribe initiative": that would hide every bribe
		console.error('Failed to check bribe initiatives:', error);
		throw error;
	}

	return results;
}

/**
 * All staked LQTY and its offset, allocated or not, from the subgraph's
 * governanceVotingPower "total"; null when the subgraph has none. A share of
 * voting power is a share of this, as upstream has it.
 */
export async function fetchTotalStake(): Promise<{ lqty: bigint; offset: bigint } | null> {
	const data = await graphQuery<GovernanceGlobalDataResponse>(GOVERNANCE_GLOBAL_DATA);
	const total = data.governanceVotingPower;
	if (!total) return null;
	return {
		lqty: BigInt(total.allocatedLQTY) + BigInt(total.unallocatedLQTY),
		offset: BigInt(total.allocatedOffset) + BigInt(total.unallocatedOffset)
	};
}

/** The epoch, when it began, and the votes counted so far. A failed read throws. */
export async function readGovernanceState(): Promise<GovernanceState> {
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

	return {
		epoch,
		epochStart,
		epochEnd: epochStart + EPOCH_DURATION,
		countedVoteLQTY: globalState[0],
		countedVoteOffset: globalState[1]
	};
}

/** The state of each initiative; one whose read failed is left out */
export async function readInitiativeStates(
	initiatives: Address[]
): Promise<Record<Address, InitiativeState>> {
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

		if (result?.status === 'success' && result.result) {
			const [status, lastEpochClaim, claimableAmount] = result.result as [number, bigint, bigint];
			states[address] = {
				address,
				status: initiativeStatusFromNumber(status),
				lastEpochClaim,
				claimableAmount
			};
		}
	}

	return states;
}

/** The votes each initiative has; one whose read failed is left out */
export async function readInitiativeVoteTotals(
	initiatives: Address[]
): Promise<Record<Address, InitiativeVoteTotals>> {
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

	return totals;
}

/**
 * What each bribe initiative has on offer for the epoch, and its token's
 * symbol ('Unknown' when that can't be read). An initiative whose bribe
 * couldn't be read is left out.
 */
export async function readCurrentEpochBribes(
	bribeInitiatives: Initiative[],
	epoch: bigint
): Promise<Record<Address, InitiativeBribe>> {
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

	return bribes;
}

/** The account's allocations to each initiative, newest first. A failed read throws. */
export async function fetchUserAllocationHistory(account: Address): Promise<UserAllocationRow[]> {
	// Try governance API first
	if (LIQUITY_GOVERNANCE_URL) {
		try {
			const data = await fetchJson(
				`${LIQUITY_GOVERNANCE_URL}/allocation/user/${account.toLowerCase()}.json`,
				{ validate: expectArray }
			);

			return (data as ApiAllocation[])
				.map((a) => ({
					epoch: a.epoch,
					initiative: a.initiative as Address,
					voteLQTY: BigInt(a.voteLQTY),
					vetoLQTY: BigInt(a.vetoLQTY),
					voteOffset: BigInt(a.voteOffset),
					vetoOffset: BigInt(a.vetoOffset)
				}))
				.sort((a, b) => b.epoch - a.epoch);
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
		// Not "never voted": that would hide every bribe the account can claim
		console.error('Failed to fetch user allocation history:', error);
		throw error;
	}
}

/** An initiative's total allocation in each epoch, newest first. A failed read throws. */
export async function fetchTotalAllocationHistory(
	initiative: Address
): Promise<TotalAllocationRow[]> {
	// Try governance API first
	if (LIQUITY_GOVERNANCE_URL) {
		try {
			const data = await fetchJson(
				`${LIQUITY_GOVERNANCE_URL}/allocation/total/${initiative.toLowerCase()}.json`,
				{ validate: expectArray }
			);

			return (data as ApiAllocation[])
				.map((a) => ({
					epoch: a.epoch,
					voteLQTY: BigInt(a.voteLQTY),
					vetoLQTY: BigInt(a.vetoLQTY),
					voteOffset: BigInt(a.voteOffset),
					vetoOffset: BigInt(a.vetoOffset)
				}))
				.sort((a, b) => b.epoch - a.epoch);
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
		// Not "nobody voted": the bribe share can't be worked out
		console.error('Failed to fetch total allocation history:', error);
		throw error;
	}
}

/**
 * Every initiative the account could have votes on, for a reset or a
 * withdrawal to cover: the union of all the subgraph's initiatives (registered
 * or not), those in the account's allocation history, the governance API's
 * list, and whatever the caller already knew. The union is what keeps an
 * unregistered initiative resettable, and the API's list covers an allocation
 * of this epoch, which its epoch-batched history files lack, when the subgraph
 * is down. `fromRemote` is false when no source answered, so the addresses are
 * only the caller's.
 */
export async function readInitiativeCandidates(
	account: Address,
	extra: Address[] = []
): Promise<{ addresses: Address[]; fromRemote: boolean }> {
	const sources = await Promise.allSettled([
		graphQuery<GovernanceGlobalDataResponse>(GOVERNANCE_GLOBAL_DATA).then((data) =>
			data.governanceInitiatives.map((i) => i.id)
		),
		fetchUserAllocationHistory(account).then((rows) => rows.map((row) => row.initiative)),
		fetchApiInitiatives().then((data) => Object.keys(data))
	]);

	const addresses = new Set(extra.map((address) => address.toLowerCase()));
	let fromRemote = false;
	for (const source of sources) {
		if (source.status === 'fulfilled') {
			fromRemote = true;
			for (const address of source.value) addresses.add(address.toLowerCase());
		}
	}

	return { addresses: [...addresses] as Address[], fromRemote };
}
