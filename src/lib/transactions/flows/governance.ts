import type { Address } from '#lib/types/index.js';
import type {
	AllocateVotingPowerRequest,
	ClaimBribesRequest,
	TxStepDefinition,
	TxFlowDefinition,
	TxFlowLink
} from '../types';
import { wagmiConfig, getProtocolContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { writeContract, estimateGas } from '@wagmi/core';
import { encodeFunctionData } from 'viem';
import { BribeInitiative, Governance as GovernanceAbi } from '#lib/abi/index.js';
import { getUserAllocatedInitiatives, getInitiativeCandidates } from '../governanceData';

// Minimum gas headroom added on top of the estimate for allocateLQTY:
// initiative onAfterAllocateLQTY hooks and epoch-boundary snapshot
// recomputation can consume substantially more than estimated.
const GAS_ALLOCATE_LQTY_MIN_HEADROOM = 500000n;
// Relative headroom: estimate / 4 (25%), whichever of the two is larger
const GAS_RELATIVE_HEADROOM_DIVISOR = 4n;

/**
 * Build the allocateLQTY arguments from the request
 */
function buildAllocationArgs(request: AllocateVotingPowerRequest): {
	initiatives: Address[];
	votes: bigint[];
	vetoes: bigint[];
} {
	// Amounts are computed at the UI level (from percentage allocations) and
	// passed through as raw LQTY. An entry with neither votes nor vetoes is
	// dropped: allocateLQTY reverts the whole call with "Governance: voting
	// nothing" on it, and a slider dragged to 0% (or a dust share that floors
	// to 0) means "no allocation", which the reset list already covers.
	const initiatives: Address[] = [];
	const votes: bigint[] = [];
	const vetoes: bigint[] = [];
	request.initiatives.forEach((initiative, i) => {
		const vote = request.votes[i] ?? 0n;
		const veto = request.vetoes[i] ?? 0n;
		if (vote === 0n && veto === 0n) return;
		initiatives.push(initiative);
		votes.push(vote);
		vetoes.push(veto);
	});
	return { initiatives, votes, vetoes };
}

/**
 * Get steps for allocating voting power to initiatives
 */
export async function getAllocateVotingPowerSteps(
	request: AllocateVotingPowerRequest
): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];

	// Build allocation arguments
	const args = buildAllocationArgs(request);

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
				throw new Error('Your voting allocations could not be fetched. Please try again later.');
			}
			const initiativesToReset = await getUserAllocatedInitiatives(
				request.account,
				candidates.addresses
			);

			const allocateArgs = [initiativesToReset, args.initiatives, args.votes, args.vetoes] as const;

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
				// Pinned: see assertExecutionContext in context.svelte.ts
				chainId: CHAIN_CONFIG.id,
				account: request.account,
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
		getBackLink: (): TxFlowLink => ({ path: 'stake/', label: 'Back to Staking' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'stake/', label: 'View Staking' })
	};
}

/**
 * Get steps for claiming bribes from initiatives
 */
export async function getClaimBribesSteps(
	request: ClaimBribesRequest
): Promise<TxStepDefinition[]> {
	// The BribeInitiative contract accepts a whole array of epochs per call and
	// requires it sorted ascending by epoch. Batch each initiative's claims into
	// a single claimBribes() step (one tx per initiative, not one per epoch).
	const byInitiative = new Map<Address, ClaimBribesRequest['claims']>();
	for (const claim of request.claims) {
		const list = byInitiative.get(claim.initiative) ?? [];
		list.push(claim);
		byInitiative.set(claim.initiative, list);
	}

	const steps: TxStepDefinition[] = [];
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
			execute: async () => {
				return writeContract(wagmiConfig, {
					// Pinned: see assertExecutionContext in context.svelte.ts
					chainId: CHAIN_CONFIG.id,
					account: request.account,
					abi: BribeInitiative,
					address: initiative,
					functionName: 'claimBribes',
					args: [claimData]
				});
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
		getBackLink: (): TxFlowLink => ({ path: 'stake/', label: 'Back to Staking' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'stake/', label: 'View Staking' })
	};
}
