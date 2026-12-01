// An account's stake and votes in Governance

import { readContract, readContracts } from '#lib/web3state/index.js';
import type { Abi } from 'viem';
import type { Address, GovernanceUserState, UserAllocation } from '#lib/types/index.js';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';
import { requireResults } from '#lib/internals/web3/results.js';

/** The account's staked LQTY, and how much of it is voted with */
export async function readUserStake(
	account: Address
): Promise<Omit<GovernanceUserState, 'allocations'>> {
	const Governance = getProtocolContract('Governance');

	const userStateResult = await readContract(wagmiConfig, {
		...Governance,
		functionName: 'userStates',
		args: [account]
	});

	const [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset] = userStateResult as [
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

/**
 * The account's votes on the given initiatives, those with something
 * allocated. A failed read throws: an allocation left out looks unallocated,
 * and a vote sized from that leaves it out of the reset list.
 */
export async function readUserAllocations(
	account: Address,
	initiatives: Address[]
): Promise<UserAllocation[]> {
	if (initiatives.length === 0) return [];

	const Governance = getProtocolContract('Governance');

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

	return allocations;
}

/** The account's stake, and its votes on the given initiatives */
export async function readGovernanceUserState(
	account: Address,
	initiatives: Address[]
): Promise<GovernanceUserState> {
	const stake = await readUserStake(account);
	return { ...stake, allocations: await readUserAllocations(account, initiatives) };
}
