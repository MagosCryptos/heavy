// Shared governance data helpers for transaction flows.
//
// Kept separate from the governance store so flows don't depend on Svelte
// runes state (and to avoid a store <-> flow circular dependency). Reset
// lists sent to allocateLQTY/resetAllocations must cover *every* initiative
// the user has LQTY allocated to on-chain — including initiatives that have
// since been unregistered and no longer appear in curated lists — otherwise
// the transaction reverts.

import { readContract, readContracts } from '@wagmi/core';
import { wagmiConfig, getProtocolContract } from '$lib/web3';
import { LIQUITY_GOVERNANCE_URL } from '$lib/web3/env';
import { graphqlClient } from '$lib/graphql/client';
import {
	GOVERNANCE_GLOBAL_DATA,
	USER_ALLOCATION_HISTORY,
	type GovernanceGlobalDataResponse,
	type UserAllocationHistoryResponse
} from '$lib/graphql/queries/governance';
import type { Address, InitiativeStatus } from '$lib/types';

export interface GovernanceUserStates {
	unallocatedLQTY: bigint;
	unallocatedOffset: bigint;
	allocatedLQTY: bigint;
	allocatedOffset: bigint;
	stakedLQTY: bigint;
	stakedOffset: bigint;
}

export async function getUserStates(account: Address): Promise<GovernanceUserStates> {
	const governance = getProtocolContract('Governance');

	const result = await readContract(wagmiConfig, {
		...governance,
		functionName: 'userStates',
		args: [account]
	});

	const [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset] = result as [
		bigint,
		bigint,
		bigint,
		bigint
	];

	return {
		unallocatedLQTY,
		unallocatedOffset,
		allocatedLQTY,
		allocatedOffset,
		stakedLQTY: allocatedLQTY + unallocatedLQTY,
		stakedOffset: allocatedOffset + unallocatedOffset
	};
}

export interface OnchainUserAllocation {
	initiative: Address;
	voteLQTY: bigint;
	voteOffset: bigint;
	vetoLQTY: bigint;
	vetoOffset: bigint;
}

/**
 * Read the user's current allocation for each given initiative from the
 * Governance contract. Throws if any read fails: a partial result could
 * produce an incomplete reset list and a reverting transaction.
 */
export async function getUserAllocations(
	account: Address,
	initiatives: Address[]
): Promise<OnchainUserAllocation[]> {
	if (initiatives.length === 0) return [];

	const governance = getProtocolContract('Governance');

	const results = (await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: initiatives.map((address) => ({
			...governance,
			functionName: 'lqtyAllocatedByUserToInitiative',
			args: [account, address]
		}))
	})) as Array<[bigint, bigint, bigint, bigint]>;

	return results.map(([voteLQTY, voteOffset, vetoLQTY, vetoOffset], i) => ({
		initiative: initiatives[i]!,
		voteLQTY,
		voteOffset,
		vetoLQTY,
		vetoOffset
	}));
}

/**
 * The initiatives the user currently has a non-zero allocation on — the
 * exact list allocateLQTY/resetAllocations must be given to reset.
 */
export async function getUserAllocatedInitiatives(
	account: Address,
	initiatives: Address[]
): Promise<Address[]> {
	const allocations = await getUserAllocations(account, initiatives);
	return allocations
		.filter(({ voteLQTY, vetoLQTY }) => voteLQTY + vetoLQTY > 0n)
		.map(({ initiative }) => initiative);
}

export interface InitiativeCandidates {
	// Deduped, lowercased addresses of every initiative the user could
	// possibly have an allocation on.
	addresses: Address[];
	// False when neither the subgraph nor the governance API responded —
	// addresses then only contains the caller-provided extras.
	fromRemote: boolean;
}

async function fetchGlobalInitiativeAddresses(): Promise<string[]> {
	const data = await graphqlClient.request<GovernanceGlobalDataResponse>(GOVERNANCE_GLOBAL_DATA);
	return data.governanceInitiatives.map((i) => i.id.toLowerCase());
}

async function fetchApiInitiativeAddresses(): Promise<string[]> {
	if (!LIQUITY_GOVERNANCE_URL) {
		throw new Error('governance API not configured');
	}
	const response = await fetch(`${LIQUITY_GOVERNANCE_URL}/initiatives.json`);
	if (!response.ok) {
		throw new Error(`governance API responded with ${response.status}`);
	}
	const data = (await response.json()) as Record<string, unknown>;
	return Object.keys(data).map((address) => address.toLowerCase());
}

async function fetchUserAllocationHistoryAddresses(account: Address): Promise<string[]> {
	if (LIQUITY_GOVERNANCE_URL) {
		try {
			const response = await fetch(
				`${LIQUITY_GOVERNANCE_URL}/allocation/user/${account.toLowerCase()}.json`
			);
			if (response.ok) {
				const data = (await response.json()) as Array<{ initiative: string }>;
				return data.map((a) => a.initiative.toLowerCase());
			}
		} catch {
			// fall through to subgraph
		}
	}

	const data = await graphqlClient.request<UserAllocationHistoryResponse>(
		USER_ALLOCATION_HISTORY,
		{ user: account.toLowerCase() }
	);
	return data.governanceAllocations.map((a) => a.initiative.id.toLowerCase());
}

/**
 * Build the candidate list for on-chain allocation checks: the union of all
 * initiatives known to the subgraph (registered or not), all initiatives in
 * the user's allocation history, and any caller-provided extras. The union
 * with history is what keeps unregistered initiatives resettable.
 */
export async function getInitiativeCandidates(
	account: Address,
	extra: Address[] = []
): Promise<InitiativeCandidates> {
	const sources = await Promise.allSettled([
		fetchGlobalInitiativeAddresses(),
		fetchUserAllocationHistoryAddresses(account),
		// The API's history files are epoch-batched, so a current-epoch
		// allocation may be missing from them; the API's registered list
		// covers that when the subgraph is down
		fetchApiInitiativeAddresses()
	]);

	const addresses = new Set<string>(extra.map((a) => a.toLowerCase()));
	let fromRemote = false;
	for (const source of sources) {
		if (source.status === 'fulfilled') {
			fromRemote = true;
			for (const address of source.value) addresses.add(address);
		}
	}

	return {
		addresses: [...addresses] as Address[],
		fromRemote
	};
}

function initiativeStatusFromNumber(status: number): InitiativeStatus {
	const statuses: Record<number, InitiativeStatus> = {
		0: 'nonexistent',
		1: 'warmup',
		2: 'skip',
		3: 'claimable',
		4: 'claimed',
		5: 'unregisterable',
		6: 'disabled'
	};
	return statuses[status] || 'nonexistent';
}

/**
 * Read each initiative's current status from the Governance contract.
 * Initiatives whose read failed are absent from the result.
 */
export async function getInitiativeStatuses(
	initiatives: Address[]
): Promise<Record<Address, InitiativeStatus>> {
	if (initiatives.length === 0) return {};

	const governance = getProtocolContract('Governance');

	const results = await readContracts(wagmiConfig, {
		allowFailure: true,
		contracts: initiatives.map((address) => ({
			...governance,
			functionName: 'getInitiativeState',
			args: [address]
		}))
	});

	const statuses: Record<Address, InitiativeStatus> = {};
	for (let i = 0; i < initiatives.length; i++) {
		const result = results[i];
		if (result?.status === 'success' && result.result) {
			const [status] = result.result as [number, bigint, bigint];
			statuses[initiatives[i]!] = initiativeStatusFromNumber(Number(status));
		}
	}
	return statuses;
}

/**
 * An initiative can receive new allocations only in these states; votes on
 * inactive initiatives must be reset, not re-allocated.
 */
export function isInitiativeStatusActive(status: InitiativeStatus): boolean {
	return (
		status !== 'disabled' &&
		status !== 'nonexistent' &&
		status !== 'unregisterable' &&
		status !== 'warmup'
	);
}
