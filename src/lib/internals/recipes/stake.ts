// Stake LQTY recipes - deposit/withdraw LQTY to Governance

import { encodeFunctionData } from 'viem';
import { getProtocolContract } from '#lib/internals/web3/index.js';
import { Governance as GovernanceAbi } from '#lib/internals/abi/index.js';
import { approvalSteps } from './approvals.js';
import { signPermit, walletSignsPermits } from './permit.js';
import { defineRecipe } from './defineRecipe.js';
import { VOTE_GAS_HEADROOM } from './governance.js';
import { allocationArgs } from './allocationArgs.js';
import type { StakeLqtyRequest, UnstakeLqtyRequest, ClaimStakingRewardsRequest } from './types.js';
import { getBytecode, isPlainAccount, type Web3FlowStepOptions } from '#lib/web3state/index.js';
import type { Address, UserAllocation } from '#lib/types/index.js';
import {
	calculateUnstakingStrategy,
	type UnstakingStrategy
} from '#lib/internals/protocol/rules.js';
import {
	readInitiativeCandidates,
	readInitiativeStates
} from '#lib/internals/governance/readers.js';
import { readUserAllocations, readUserStake } from '#lib/internals/governance/userState.js';
import { readUserProxyAddress } from '#lib/internals/governance/userProxy.js';

/**
 * Check if the user's staking proxy has been deployed.
 *
 * Deployment is decided by bytecode presence, never by calling a method on the
 * proxy. The deployed UserProxy is a minimal clone: it exposes no `owner()`, so
 * probing with one reverts on a proxy that exists, reads as "not deployed", and
 * prepends a `deployUserProxy` step that then reverts `UserProxyAlreadyDeployed`
 * — blocking every user who has staked before.
 */
async function hasUserProxy(account: Address): Promise<boolean> {
	const proxyAddress = await readUserProxyAddress(account);

	// The layer's read, at the block the other reads are made at: one made
	// after the proxy was deployed is of that block or a later one, where a
	// node asked for `latest` may still answer from the block before, and the
	// stake after a first one would be built to deploy it again
	const bytecode = await getBytecode({ address: proxyAddress });

	// getBytecode returns undefined for an account with no code; a deployed
	// clone returns a non-empty hex string.
	//
	// A failed read is deliberately not caught. Guessing either way sends the
	// user into a transaction that reverts — guessing "missing" re-deploys an
	// existing proxy, guessing "present" stakes without one — so the recipe
	// refuses to be built rather than prompting the wallet on a coin flip.
	return bytecode !== undefined && bytecode !== '0x';
}

/**
 * Whether to stake with a permit: the account signs with its own key, since
 * the token checks the signature with ecrecover, which only such an account's
 * passes, and its wallet hasn't already failed to sign one.
 */
async function canStakeViaPermit(account: Address): Promise<boolean> {
	return walletSignsPermits(account) && (await isPlainAccount({ address: account }));
}

/**
 * Build steps for staking LQTY.
 *
 * When the proxy needs an allowance, a plain account signs a permit and
 * stakes in one transaction: depositLQTYViaPermit deploys the proxy if it
 * isn't there, applies the permit and stakes. Any other account (a Safe, a
 * smart wallet) deploys the proxy, approves the exact amount and stakes,
 * one transaction each (decision P11).
 */
export async function getStakeLqtySteps(request: StakeLqtyRequest): Promise<Web3FlowStepOptions[]> {
	const steps: Web3FlowStepOptions[] = [];
	const governance = getProtocolContract('Governance');
	const lqtyToken = getProtocolContract('LqtyToken');

	// Check if user proxy exists
	const hasProxy = await hasUserProxy(request.account);

	// The LQTY allowance goes to the user's proxy: computed locally and
	// confirmed by the RPC, never taken from the RPC alone
	const proxyAddress = await readUserProxyAddress(request.account);

	// The approval step, or none when the allowance covers the stake
	const approval = await approvalSteps({
		id: 'approve',
		label: 'Approve LQTY',
		token: lqtyToken.address,
		account: request.account,
		spender: proxyAddress,
		amount: request.amount
	});

	if (approval.length > 0 && (await canStakeViaPermit(request.account))) {
		return [
			{
				id: 'signAndStake',
				label: 'Sign & stake',
				send: async (writeContract) => {
					const permit = await signPermit({
						account: request.account,
						token: lqtyToken.address,
						spender: proxyAddress,
						value: request.amount
					});
					// The proxy ignores a permit LQTY rejects, and the stake
					// then fails on the allowance: the simulation catches that
					// before the wallet prompts (see describeTxError)
					return writeContract({
						...governance,
						account: request.account,
						functionName: 'depositLQTYViaPermit',
						args: [
							request.amount,
							{
								owner: request.account,
								spender: proxyAddress,
								value: request.amount,
								...permit
							}
						]
					});
				}
			}
		];
	}

	if (!hasProxy) {
		steps.push({
			id: 'deployProxy',
			label: 'Initialize Staking',
			send: (writeContract) =>
				writeContract({
					...governance,
					account: request.account,
					functionName: 'deployUserProxy'
				})
		});
	}

	steps.push(...approval);

	// Deposit step
	steps.push({
		id: 'stake',
		label: 'Stake LQTY',
		send: (writeContract) =>
			writeContract({
				...governance,
				account: request.account,
				functionName: 'depositLQTY',
				args: [request.amount]
			})
	});

	return steps;
}

/**
 * Build the calldata sequence for a multiDelegateCall that resets or
 * re-allocates votes as needed, then withdraws.
 */
function buildUnstakeInputs(
	strategy: UnstakingStrategy,
	allocatedInitiatives: Address[],
	unstakeAmount: bigint
): `0x${string}`[] {
	const inputs: `0x${string}`[] = [];

	if (strategy.kind === 'reset') {
		inputs.push(
			encodeFunctionData({
				abi: GovernanceAbi,
				functionName: 'resetAllocations',
				args: [allocatedInitiatives, true]
			})
		);
	} else if (strategy.kind === 'reallocate') {
		const { initiatives, votes, vetoes } = allocationArgs(strategy.allocations);

		inputs.push(
			encodeFunctionData({
				abi: GovernanceAbi,
				functionName: 'allocateLQTY',
				args: [allocatedInitiatives, initiatives, votes, vetoes]
			})
		);
	}

	inputs.push(
		encodeFunctionData({
			abi: GovernanceAbi,
			functionName: 'withdrawLQTY',
			args: [unstakeAmount]
		})
	);

	return inputs;
}

/**
 * Build steps for unstaking LQTY
 */
export async function getUnstakeLqtySteps(
	request: UnstakeLqtyRequest
): Promise<Web3FlowStepOptions[]> {
	const governance = getProtocolContract('Governance');

	return [
		{
			id: 'unstake',
			label: 'Unstake LQTY',
			send: async (writeContract) => {
				const userStates = await readUserStake(request.account);

				// A stale UI amount would otherwise flow into negative int256
				// vote allocations and an opaque wallet error
				if (request.amount > userStates.stakedLQTY) {
					throw new Error('Unstake amount exceeds your staked LQTY balance.');
				}

				const candidates = await readInitiativeCandidates(request.account);
				let nonZeroAllocations: UserAllocation[] = [];
				let allocationsUnknown = !candidates.fromRemote;
				if (!allocationsUnknown) {
					try {
						nonZeroAllocations = await readUserAllocations(request.account, candidates.addresses);
					} catch {
						allocationsUnknown = true;
					}
				}

				// The user has allocated LQTY but we couldn't determine (or
				// couldn't find) where it is allocated. Withdrawing is then only
				// possible from the unallocated portion.
				if (
					userStates.allocatedLQTY > 0n &&
					(allocationsUnknown || nonZeroAllocations.length === 0)
				) {
					if (userStates.unallocatedLQTY < request.amount) {
						throw new Error(
							'Your voting allocations could not be fetched. ' +
								'Please try again later or manually reset your voting allocations first.'
						);
					}
					nonZeroAllocations = [];
				}

				// Withdrawing draws from unallocated LQTY only, so no allocation
				// handling is needed when it covers the amount
				if (nonZeroAllocations.length === 0 || userStates.unallocatedLQTY >= request.amount) {
					return writeContract({
						...governance,
						account: request.account,
						functionName: 'withdrawLQTY',
						args: [request.amount]
					});
				}

				const allocatedInitiatives = nonZeroAllocations.map(({ initiative }) => initiative);
				const isFullUnstake = request.amount === userStates.stakedLQTY;

				// A full unstake resets every vote; nothing may stay
				let strategy: UnstakingStrategy = { kind: 'reset' };
				if (!isFullUnstake) {
					const states = await readInitiativeStates(allocatedInitiatives).catch(
						(cause: unknown) => {
							throw new Error(
								'Initiative states could not be fetched. ' +
									'Please try again later or manually reset your voting allocations first.',
								{ cause }
							);
						}
					);
					strategy = calculateUnstakingStrategy(
						userStates,
						nonZeroAllocations,
						request.amount,
						states
					);
				}

				const inputs = buildUnstakeInputs(strategy, allocatedInitiatives, request.amount);

				// It resets or re-casts the votes first
				return writeContract(
					{
						...governance,
						account: request.account,
						functionName: 'multiDelegateCall',
						args: [inputs]
					},
					{ minGasHeadroom: VOTE_GAS_HEADROOM }
				);
			}
		}
	];
}

/**
 * Build steps for claiming staking rewards
 */
export async function getClaimStakingRewardsSteps(
	request: ClaimStakingRewardsRequest
): Promise<Web3FlowStepOptions[]> {
	const governance = getProtocolContract('Governance');

	return [
		{
			id: 'claim',
			label: 'Claim Rewards',
			send: (writeContract) =>
				writeContract({
					...governance,
					account: request.account,
					functionName: 'claimFromStakingV1',
					args: [request.account]
				})
		}
	];
}

/**
 * The recipe for staking LQTY
 */
export const stakeLqtyRecipe = defineRecipe<StakeLqtyRequest>({
	title: 'Stake LQTY',
	invalidates: ['balances', 'stake'],
	getSteps: getStakeLqtySteps,
	getSuccessMessage: () => 'Successfully staked LQTY',
	getBackLink: () => ({ path: 'stake/', label: 'Back to Stake' }),
	getSuccessLink: () => ({ path: 'stake/', label: 'View Stake' })
});

/**
 * The recipe for unstaking LQTY
 */
export const unstakeLqtyRecipe = defineRecipe<UnstakeLqtyRequest>({
	title: 'Unstake LQTY',
	invalidates: ['balances', 'stake'],
	getSteps: getUnstakeLqtySteps,
	getSuccessMessage: () => 'Successfully unstaked LQTY',
	getBackLink: () => ({ path: 'stake/', label: 'Back to Stake' }),
	getSuccessLink: () => ({ path: 'stake/', label: 'View Stake' })
});

/**
 * The recipe for claiming staking rewards
 */
export const claimStakingRewardsRecipe = defineRecipe<ClaimStakingRewardsRequest>({
	title: 'Claim Staking Rewards',
	invalidates: ['balances', 'stake'],
	getSteps: getClaimStakingRewardsSteps,
	getSuccessMessage: () => 'Successfully claimed staking rewards',
	getBackLink: () => ({ path: 'stake/', label: 'Back to Stake' }),
	getSuccessLink: () => ({ path: 'stake/', label: 'View Stake' })
});
