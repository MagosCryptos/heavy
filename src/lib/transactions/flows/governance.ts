import type { Address } from '$lib/types';
import type {
	AllocateVotingPowerRequest,
	ClaimBribesRequest,
	TxStepDefinition,
	TxFlowDefinition
} from '../types';
import { wagmiConfig, getProtocolContract } from '$lib/web3';
import { writeContract, readContract, readContracts } from '@wagmi/core';
import { BribeInitiative } from '$lib/abi';

// Gas headroom for allocateLQTY
const GAS_ALLOCATE_LQTY_MIN_HEADROOM = 500000n;

/**
 * Get the initiatives that the user has already allocated to
 * (needed to reset before allocating to new initiatives)
 */
async function getUserAllocatedInitiatives(
	account: Address,
	registeredInitiatives: Address[]
): Promise<Address[]> {
	const Governance = getProtocolContract('Governance');

	if (registeredInitiatives.length === 0) return [];

	const results = await readContracts(wagmiConfig, {
		contracts: registeredInitiatives.map((address) => ({
			...Governance,
			functionName: 'lqtyAllocatedByUserToInitiative',
			args: [account, address]
		})),
		allowFailure: true
	});

	const allocated: Address[] = [];

	for (let i = 0; i < registeredInitiatives.length; i++) {
		const result = results[i];
		if (result?.status === 'success' && result.result) {
			const [voteLQTY, , vetoLQTY] = result.result as [bigint, bigint, bigint, bigint];
			if (voteLQTY > 0n || vetoLQTY > 0n) {
				allocated.push(registeredInitiatives[i]!);
			}
		}
	}

	return allocated;
}

/**
 * Get user states from Governance contract
 */
async function getUserStates(account: Address): Promise<{ stakedLQTY: bigint; stakedOffset: bigint }> {
	const Governance = getProtocolContract('Governance');
	const result = await readContract(wagmiConfig, {
		...Governance,
		functionName: 'userStates',
		args: [account]
	});

	const [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset] =
		result as [bigint, bigint, bigint, bigint];

	return {
		stakedLQTY: allocatedLQTY + unallocatedLQTY,
		stakedOffset: allocatedOffset + unallocatedOffset
	};
}

/**
 * Build the allocateLQTY arguments from the request
 */
function buildAllocationArgs(
	request: AllocateVotingPowerRequest,
	stakedLQTY: bigint
): {
	initiatives: Address[];
	votes: bigint[];
	vetoes: bigint[];
} {
	const initiatives = request.initiatives;
	const votes = [...request.votes];
	const vetoes = [...request.vetoes];

	// If user provided raw amounts, use them directly
	// Otherwise calculate proportionally from percentage allocations
	let totalVotes = votes.reduce((a, b) => a + b, 0n);
	let totalVetoes = vetoes.reduce((a, b) => a + b, 0n);

	// If all zeros but we have staked LQTY, we need to calculate from allocations
	if (totalVotes === 0n && totalVetoes === 0n && stakedLQTY > 0n) {
		// User might have passed percentages (0-10000 basis points)
		// This would be handled at the UI level
	}

	return {
		initiatives,
		votes,
		vetoes
	};
}

/**
 * Get steps for allocating voting power to initiatives
 */
export async function getAllocateVotingPowerSteps(
	request: AllocateVotingPowerRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Get user's staked LQTY
	const { stakedLQTY } = await getUserStates(request.account);

	// Build allocation arguments
	const args = buildAllocationArgs(request, stakedLQTY);

	steps.push({
		id: 'allocateVotingPower',
		label: 'Cast votes',
		execute: async () => {
			const Governance = getProtocolContract('Governance');

			// If initiativesToReset is not provided, we need to detect user's current allocations
			// The caller should provide this from the governance store to avoid circular dependency
			let initiativesToReset = request.initiativesToReset;

			// If not provided but we have new initiatives, try to detect (requires known initiatives list)
			if (initiativesToReset.length === 0 && request.initiatives.length > 0) {
				// Use the new initiatives as a base for detection
				initiativesToReset = await getUserAllocatedInitiatives(
					request.account,
					request.initiatives
				);
			}

			const hash = await writeContract(wagmiConfig, {
				...Governance,
				functionName: 'allocateLQTY',
				args: [
					initiativesToReset,
					args.initiatives,
					args.votes,
					args.vetoes
				],
				gas: GAS_ALLOCATE_LQTY_MIN_HEADROOM
			});

			return hash;
		}
	});

	return steps;
}

/**
 * Get the flow definition for allocating voting power
 */
export function getAllocateVotingPowerFlowDefinition(
	request: AllocateVotingPowerRequest
): TxFlowDefinition<AllocateVotingPowerRequest> {
	return {
		id: 'allocateVotingPower',
		title: 'Cast Votes',
		getSteps: () => getAllocateVotingPowerSteps(request),
		getSuccessMessage: (req) => {
			const count = req.initiatives.length;
			if (count === 0) {
				return 'Successfully reset all vote allocations';
			}
			return `Successfully allocated votes to ${count} initiative${count === 1 ? '' : 's'}`;
		},
		getBackLink: () => ({ path: '/stake', label: 'Back to Staking' }),
		getSuccessLink: () => ({ path: '/stake', label: 'View Staking' })
	};
}

/**
 * Get steps for claiming bribes from initiatives
 */
export async function getClaimBribesSteps(
	request: ClaimBribesRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Group claims by initiative for batching
	for (const claim of request.claims) {
		steps.push({
			id: `claimBribe-${claim.initiative}-${claim.epoch}`,
			label: `Claim from ${claim.initiative.slice(0, 8)}...`,
			execute: async () => {
				const hash = await writeContract(wagmiConfig, {
					abi: BribeInitiative,
					address: claim.initiative,
					functionName: 'claimBribes',
					args: [
						[{
							epoch: claim.epoch,
							prevLQTYAllocationEpoch: claim.prevLQTYAllocationEpoch,
							prevTotalLQTYAllocationEpoch: claim.prevTotalLQTYAllocationEpoch
						}]
					]
				});

				return hash;
			}
		});
	}

	return steps;
}

/**
 * Get the flow definition for claiming bribes
 */
export function getClaimBribesFlowDefinition(
	request: ClaimBribesRequest
): TxFlowDefinition<ClaimBribesRequest> {
	return {
		id: 'claimBribes',
		title: 'Claim Bribes',
		getSteps: () => getClaimBribesSteps(request),
		getSuccessMessage: (req) => {
			const count = req.claims.length;
			return `Successfully claimed bribes from ${count} initiative${count === 1 ? '' : 's'}`;
		},
		getBackLink: () => ({ path: '/stake', label: 'Back to Staking' }),
		getSuccessLink: () => ({ path: '/stake', label: 'View Staking' })
	};
}
