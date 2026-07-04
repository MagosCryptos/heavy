import type { Address } from '$lib/types';
import type {
	AllocateVotingPowerRequest,
	ClaimBribesRequest,
	TxStepDefinition,
	TxFlowDefinition
} from '../types';
import { wagmiConfig, getProtocolContract } from '$lib/web3';
import { writeContract, estimateGas } from '@wagmi/core';
import { encodeFunctionData } from 'viem';
import { BribeInitiative, Governance as GovernanceAbi } from '$lib/abi';
import {
	getUserStates,
	getUserAllocatedInitiatives,
	getInitiativeCandidates
} from '../governanceData';

// Minimum gas headroom added on top of the estimate for allocateLQTY:
// initiative onAfterAllocateLQTY hooks and epoch-boundary snapshot
// recomputation can consume substantially more than estimated.
const GAS_ALLOCATE_LQTY_MIN_HEADROOM = 500000n;
// Relative headroom: estimate / 4 (25%), whichever of the two is larger
const GAS_RELATIVE_HEADROOM_DIVISOR = 4n;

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

			// The reset list must cover every initiative the user has LQTY
			// allocated to on-chain — including ones that have since been
			// unregistered — or allocateLQTY reverts. Candidates are the union
			// of all subgraph initiatives, the user's allocation history, and
			// whatever the caller knew about; the actual reset list is then
			// verified on-chain against that union.
			const candidates = await getInitiativeCandidates(request.account, [
				...request.initiativesToReset,
				...request.initiatives
			]);
			if (!candidates.fromRemote) {
				// Proceeding on caller-provided data alone risks an incomplete
				// reset list and a reverting transaction
				throw new Error(
					'Your voting allocations could not be fetched. Please try again later.'
				);
			}
			const initiativesToReset = await getUserAllocatedInitiatives(
				request.account,
				candidates.addresses
			);

			const allocateArgs = [
				initiativesToReset,
				args.initiatives,
				args.votes,
				args.vetoes
			] as const;

			// Estimate first (also surfaces reverts before the wallet), then
			// top up with headroom — the estimate alone can be too low
			const estimate = await estimateGas(wagmiConfig, {
				to: Governance.address,
				account: request.account,
				data: encodeFunctionData({
					abi: GovernanceAbi,
					functionName: 'allocateLQTY',
					args: allocateArgs
				})
			});
			const relativeHeadroom = estimate / GAS_RELATIVE_HEADROOM_DIVISOR;
			const headroom =
				relativeHeadroom > GAS_ALLOCATE_LQTY_MIN_HEADROOM
					? relativeHeadroom
					: GAS_ALLOCATE_LQTY_MIN_HEADROOM;

			const hash = await writeContract(wagmiConfig, {
				...Governance,
				functionName: 'allocateLQTY',
				args: allocateArgs,
				gas: estimate + headroom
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
