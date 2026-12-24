import type { Address } from '#lib/types/index.js';
import { defineRecipe } from './defineRecipe.js';
import { allocationArgs } from './allocationArgs.js';
import type { AllocateVotingPowerRequest, ClaimBribesRequest } from './types.js';
import { type Web3FlowStepOptions } from '#lib/web3state/index.js';
import { getProtocolContract } from '#lib/internals/web3/index.js';
import { BribeInitiative } from '#lib/internals/abi/index.js';
import { readInitiativeCandidates } from '#lib/internals/governance/readers.js';
import { readUserAllocations } from '#lib/internals/governance/userState.js';

/**
 * The least gas over the estimate for a write that moves votes (allocateLQTY,
 * resetAllocations): each initiative's onAfterAllocateLQTY hook and the
 * snapshots at an epoch boundary can cost much more than was estimated. The
 * same vote cast past the next boundary took 27k and 124k more for two voters
 * of mainnet, and the second failed on its bare estimate (2026-12-20).
 */
export const VOTE_GAS_HEADROOM = 500000n;

/** How many initiatives a request votes on. None is what withdraws every vote. */
function votesCast(request: AllocateVotingPowerRequest): number {
	return allocationArgs(request.allocations).initiatives.length;
}

/**
 * Get steps for allocating voting power to initiatives
 */
export async function getAllocateVotingPowerSteps(
	request: AllocateVotingPowerRequest
): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];

	// Build allocation arguments
	const args = allocationArgs(request.allocations);

	steps.push({
		id: 'allocateVotingPower',
		label: votesCast(request) > 0 ? 'Cast votes' : 'Withdraw all votes',
		send: async (writeContract) => {
			const Governance = getProtocolContract('Governance');

			// The reset list must cover every initiative the user has LQTY
			// allocated to on-chain — including ones that have since been
			// unregistered — or allocateLQTY reverts. Candidates are the union
			// of all subgraph initiatives, the user's allocation history, and
			// whatever the caller knew about; the actual reset list is then
			// verified on-chain against that union.
			const candidates = await readInitiativeCandidates(request.account, [
				...request.initiativesToReset,
				...request.allocations.map((a) => a.initiative)
			]);
			if (!candidates.fromRemote) {
				// Proceeding on caller-provided data alone risks an incomplete
				// reset list and a reverting transaction
				throw new Error('Your voting allocations could not be fetched. Please try again later.');
			}
			const initiativesToReset = (
				await readUserAllocations(request.account, candidates.addresses)
			).map(({ initiative }) => initiative);

			return writeContract(
				{
					...Governance,
					account: request.account,
					functionName: 'allocateLQTY',
					args: [initiativesToReset, args.initiatives, args.votes, args.vetoes]
				},
				{ minGasHeadroom: VOTE_GAS_HEADROOM }
			);
		}
	});

	return steps;
}

/**
 * The recipe for allocating voting power
 */
export const allocateVotingPowerRecipe = defineRecipe<AllocateVotingPowerRequest>({
	title: (request) => (votesCast(request) > 0 ? 'Cast Votes' : 'Withdraw All Votes'),
	invalidates: ['stake'],
	getSteps: getAllocateVotingPowerSteps,
	getSuccessMessage: (request) => {
		const count = votesCast(request);
		if (count === 0) return 'Successfully withdrew all your votes';
		return `Successfully allocated votes to ${count} initiative${count === 1 ? '' : 's'}`;
	},
	getBackLink: () => ({ path: 'stake/', label: 'Back to Staking' }),
	getSuccessLink: () => ({ path: 'stake/', label: 'View Staking' })
});

/**
 * Get steps for claiming bribes from initiatives
 */
export async function getClaimBribesSteps(
	request: ClaimBribesRequest
): Promise<Web3FlowStepOptions[]> {
	// The BribeInitiative contract accepts a whole array of epochs per call, and
	// its interface asks for them oldest first (it checks each on its own). Batch
	// each initiative's claims into a single claimBribes() step (one tx per
	// initiative, not one per epoch).
	const byInitiative = new Map<Address, ClaimBribesRequest['claims']>();
	for (const claim of request.claims) {
		const list = byInitiative.get(claim.initiative) ?? [];
		list.push(claim);
		byInitiative.set(claim.initiative, list);
	}

	const steps: Web3FlowStepOptions[] = [];
	for (const [initiative, claims] of byInitiative) {
		const claimData = claims
			.slice()
			.sort((a, b) => (a.epoch < b.epoch ? -1 : a.epoch > b.epoch ? 1 : 0))
			.map((c) => ({
				epoch: c.epoch,
				prevLQTYAllocationEpoch: c.prevLQTYAllocationEpoch,
				prevTotalLQTYAllocationEpoch: c.prevTotalLQTYAllocationEpoch
			}));

		steps.push({
			id: `claimBribe-${initiative}`,
			label: `Claim from ${initiative.slice(0, 8)}...`,
			// The epochs named are the scan's, and a claim that names a wrong one
			// reverts however often it is sent
			drops: ['quotes'],
			send: (writeContract) =>
				writeContract({
					account: request.account,
					abi: BribeInitiative,
					address: initiative,
					functionName: 'claimBribes',
					args: [claimData]
				})
		});
	}

	return steps;
}

/**
 * The recipe for claiming bribes
 */
export const claimBribesRecipe = defineRecipe<ClaimBribesRequest>({
	title: 'Claim Bribes',
	invalidates: ['balances', 'stake'],
	getSteps: getClaimBribesSteps,
	getSuccessMessage: (request) => {
		// A claim is one epoch of one initiative; the steps are one per initiative
		const count = new Set(request.claims.map((c) => c.initiative)).size;
		return `Successfully claimed bribes from ${count} initiative${count === 1 ? '' : 's'}`;
	},
	getBackLink: () => ({ path: 'stake/', label: 'Back to Staking' }),
	getSuccessLink: () => ({ path: 'stake/', label: 'View Staking' })
});
