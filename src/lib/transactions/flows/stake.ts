// Stake LQTY flow - deposit/withdraw LQTY to Governance

import { readContract, getBytecode } from '@wagmi/core';
import { encodeFunctionData } from 'viem';
import { wagmiConfig, getProtocolContract, isPlainAccount, CHAIN_CONFIG } from '#lib/web3/index.js';
import { sendChecked } from '../write';
import { Governance as GovernanceAbi } from '#lib/abi/index.js';
import { needsApproval, approveToken } from '../approvals';
import { signPermit, walletSignsPermits } from '../permit';
import {
	getUserStates,
	getUserAllocations,
	getInitiativeCandidates,
	getInitiativeStatuses,
	isInitiativeStatusActive,
	type GovernanceUserStates,
	type OnchainUserAllocation
} from '../governanceData';
import type {
	StakeLqtyRequest,
	UnstakeLqtyRequest,
	ClaimStakingRewardsRequest,
	TxStepDefinition,
	TxFlowLink
} from '../types';
import type { Address, InitiativeStatus } from '#lib/types/index.js';
import { readUserProxyAddress } from '#lib/governance/userProxy.js';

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

	const bytecode = await getBytecode(wagmiConfig, {
		address: proxyAddress,
		chainId: CHAIN_CONFIG.id
	});

	// getBytecode returns undefined for an account with no code; a deployed
	// clone returns a non-empty hex string.
	//
	// A failed read is deliberately not caught. Guessing either way sends the
	// user into a transaction that reverts — guessing "missing" re-deploys an
	// existing proxy, guessing "present" stakes without one — so the flow
	// refuses to be built rather than prompting the wallet on a coin flip.
	return bytecode !== undefined && bytecode !== '0x';
}

/**
 * Whether to stake with a permit: the account signs with its own key (see
 * isPlainAccount), and its wallet hasn't already failed to sign one.
 */
async function canStakeViaPermit(account: Address): Promise<boolean> {
	return walletSignsPermits(account) && (await isPlainAccount(account));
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
export async function getStakeLqtySteps(request: StakeLqtyRequest): Promise<TxStepDefinition[]> {
	const steps: TxStepDefinition[] = [];
	const governance = getProtocolContract('Governance');
	const lqtyToken = getProtocolContract('LqtyToken');

	// Check if user proxy exists
	const hasProxy = await hasUserProxy(request.account);

	// The LQTY allowance goes to the user's proxy: computed locally and
	// confirmed by the RPC, never taken from the RPC alone
	const proxyAddress = await readUserProxyAddress(request.account);

	// Check if LQTY approval is needed
	const needsLqtyApproval = await needsApproval(
		lqtyToken.address,
		request.account,
		proxyAddress,
		request.amount
	);

	if (needsLqtyApproval && (await canStakeViaPermit(request.account))) {
		return [
			{
				id: 'signAndStake',
				label: 'Sign & stake',
				execute: async () => {
					const permit = await signPermit({
						account: request.account,
						token: lqtyToken.address,
						spender: proxyAddress,
						value: request.amount
					});
					// The proxy ignores a permit LQTY rejects, and the stake
					// then fails on the allowance: the simulation catches that
					// before the wallet prompts (see describeTxError)
					return sendChecked({
						...governance,
						// Pinned: see assertExecutionContext in context.svelte.ts
						chainId: CHAIN_CONFIG.id,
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
			execute: async () => {
				return sendChecked({
					...governance,
					// Pinned: see assertExecutionContext in context.svelte.ts
					chainId: CHAIN_CONFIG.id,
					account: request.account,
					functionName: 'deployUserProxy'
				});
			}
		});
	}

	if (needsLqtyApproval) {
		steps.push({
			id: 'approve',
			label: 'Approve LQTY',
			execute: async () => {
				return approveToken(request.account, lqtyToken.address, proxyAddress, request.amount);
			}
		});
	}

	// Deposit step
	steps.push({
		id: 'stake',
		label: 'Stake LQTY',
		execute: async () => {
			return sendChecked({
				...governance,
				// Pinned: see assertExecutionContext in context.svelte.ts
				chainId: CHAIN_CONFIG.id,
				account: request.account,
				functionName: 'depositLQTY',
				args: [request.amount]
			});
		}
	});

	return steps;
}

/** How a partial unstake treats the account's votes */
export type UnstakingStrategy =
	/** Unallocated LQTY covers it: just withdraw */
	| { kind: 'withdraw' }
	/** Reset every vote, then withdraw */
	| { kind: 'reset' }
	/** Reset, vote again with what may stay, scaled to the remaining stake, then withdraw */
	| {
			kind: 'reallocate';
			allocations: Record<Address, { amount: bigint; vote: 'for' | 'against' }>;
	  };

/**
 * Decide how a partial unstake must handle existing vote allocations.
 * Withdrawing only draws from unallocated LQTY, so when it doesn't cover the
 * amount, allocations must be reset — and re-allocations may only target
 * initiatives still in an active state, scaled down to the remaining stake.
 */
export function calculateUnstakingStrategy(
	userStates: GovernanceUserStates,
	nonZeroAllocations: OnchainUserAllocation[],
	unstakeAmount: bigint,
	initiativeStatuses: Record<Address, InitiativeStatus>
): UnstakingStrategy {
	const { unallocatedLQTY, stakedLQTY } = userStates;
	const remainingStakedLQTY = stakedLQTY - unstakeAmount;

	if (nonZeroAllocations.length === 0 || unallocatedLQTY >= unstakeAmount) {
		return { kind: 'withdraw' };
	}

	const activeAllocations = nonZeroAllocations.filter((allocation) => {
		const status = initiativeStatuses[allocation.initiative];
		return status !== undefined && isInitiativeStatusActive(status);
	});

	if (activeAllocations.length === 0) {
		return { kind: 'reset' };
	}

	const activeAllocatedTotal = activeAllocations.reduce(
		(sum, allocation) => sum + allocation.voteLQTY + allocation.vetoLQTY,
		0n
	);

	const needsScaling = remainingStakedLQTY < activeAllocatedTotal;
	const newAllocations: Record<Address, { amount: bigint; vote: 'for' | 'against' }> = {};

	for (const allocation of activeAllocations) {
		const previousLQTY = allocation.voteLQTY + allocation.vetoLQTY;
		const amount = needsScaling
			? (previousLQTY * remainingStakedLQTY) / activeAllocatedTotal
			: previousLQTY;
		// Scaled-to-zero entries would revert allocateLQTY ("Governance:
		// voting nothing") and take the whole multiDelegateCall down with them
		if (amount === 0n) continue;
		newAllocations[allocation.initiative] = {
			amount,
			vote: allocation.voteLQTY > allocation.vetoLQTY ? 'for' : 'against'
		};
	}

	if (Object.keys(newAllocations).length === 0) {
		return { kind: 'reset' };
	}

	return { kind: 'reallocate', allocations: newAllocations };
}

/** What unstaking `amount` does to the account's votes, for the form to say before it is sent */
export type UnstakeVoteEffect = 'none' | 'reset' | 'recast' | 'unknown';

/**
 * The same decision the unstake step makes, from what the stores already
 * hold: 'none' when no vote is touched, 'reset' when every vote is cleared,
 * 'recast' when they are cleared and cast again on the initiatives still open
 * (scaled to what remains), and 'unknown' when the initiatives' states haven't
 * loaded, so the answer could be either.
 */
export function unstakeVoteEffect(
	userState: GovernanceUserStates & { allocations: OnchainUserAllocation[] },
	statuses: Record<Address, InitiativeStatus>,
	amount: bigint
): UnstakeVoteEffect {
	const allocated = userState.allocations.filter((a) => a.voteLQTY + a.vetoLQTY > 0n);
	// Withdrawing draws from unallocated LQTY first
	if (allocated.length === 0 || userState.unallocatedLQTY >= amount) return 'none';
	// A full unstake resets every vote; nothing may stay
	if (amount >= userState.stakedLQTY) return 'reset';
	if (allocated.some((a) => !(a.initiative in statuses))) return 'unknown';
	const strategy = calculateUnstakingStrategy(userState, allocated, amount, statuses);
	return strategy.kind === 'reallocate' ? 'recast' : strategy.kind === 'reset' ? 'reset' : 'none';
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
		const initiativeAddresses = Object.keys(strategy.allocations) as Address[];
		const votes = initiativeAddresses.map(() => 0n);
		const vetoes = initiativeAddresses.map(() => 0n);

		for (const [index, address] of initiativeAddresses.entries()) {
			const allocation = strategy.allocations[address]!;
			if (allocation.vote === 'for') {
				votes[index] = allocation.amount;
			} else {
				vetoes[index] = allocation.amount;
			}
		}

		inputs.push(
			encodeFunctionData({
				abi: GovernanceAbi,
				functionName: 'allocateLQTY',
				args: [allocatedInitiatives, initiativeAddresses, votes, vetoes]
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
): Promise<TxStepDefinition[]> {
	const governance = getProtocolContract('Governance');

	return [
		{
			id: 'unstake',
			label: 'Unstake LQTY',
			execute: async () => {
				const userStates = await getUserStates(request.account);

				// A stale UI amount would otherwise flow into negative int256
				// vote allocations and an opaque wallet error
				if (request.amount > userStates.stakedLQTY) {
					throw new Error('Unstake amount exceeds your staked LQTY balance.');
				}

				const candidates = await getInitiativeCandidates(request.account);
				let nonZeroAllocations: OnchainUserAllocation[] = [];
				let allocationsUnknown = !candidates.fromRemote;
				if (!allocationsUnknown) {
					try {
						const allocations = await getUserAllocations(request.account, candidates.addresses);
						nonZeroAllocations = allocations.filter(
							({ voteLQTY, vetoLQTY }) => voteLQTY + vetoLQTY > 0n
						);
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
					return sendChecked({
						...governance,
						// Pinned: see assertExecutionContext in context.svelte.ts
						chainId: CHAIN_CONFIG.id,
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
					const statuses = await getInitiativeStatuses(allocatedInitiatives);
					if (allocatedInitiatives.some((address) => !(address in statuses))) {
						throw new Error(
							'Initiative states could not be fetched. ' +
								'Please try again later or manually reset your voting allocations first.'
						);
					}
					strategy = calculateUnstakingStrategy(
						userStates,
						nonZeroAllocations,
						request.amount,
						statuses
					);
				}

				const inputs = buildUnstakeInputs(strategy, allocatedInitiatives, request.amount);

				return sendChecked({
					...governance,
					// Pinned: see assertExecutionContext in context.svelte.ts
					chainId: CHAIN_CONFIG.id,
					account: request.account,
					functionName: 'multiDelegateCall',
					args: [inputs]
				});
			}
		}
	];
}

/**
 * Build steps for claiming staking rewards
 */
export async function getClaimStakingRewardsSteps(
	request: ClaimStakingRewardsRequest
): Promise<TxStepDefinition[]> {
	const governance = getProtocolContract('Governance');

	return [
		{
			id: 'claim',
			label: 'Claim Rewards',
			execute: async () => {
				return sendChecked({
					...governance,
					// Pinned: see assertExecutionContext in context.svelte.ts
					chainId: CHAIN_CONFIG.id,
					account: request.account,
					functionName: 'claimFromStakingV1',
					args: [request.account]
				});
			}
		}
	];
}

/**
 * Get flow definition for staking LQTY
 */
export function getStakeLqtyFlowDefinition(request: StakeLqtyRequest) {
	return {
		title: 'Stake LQTY',
		getSteps: () => getStakeLqtySteps(request),
		getSuccessMessage: () => 'Successfully staked LQTY',
		getBackLink: (): TxFlowLink => ({ path: 'stake/', label: 'Back to Stake' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'stake/', label: 'View Stake' })
	};
}

/**
 * Get flow definition for unstaking LQTY
 */
export function getUnstakeLqtyFlowDefinition(request: UnstakeLqtyRequest) {
	return {
		title: 'Unstake LQTY',
		getSteps: () => getUnstakeLqtySteps(request),
		getSuccessMessage: () => 'Successfully unstaked LQTY',
		getBackLink: (): TxFlowLink => ({ path: 'stake/', label: 'Back to Stake' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'stake/', label: 'View Stake' })
	};
}

/**
 * Get flow definition for claiming staking rewards
 */
export function getClaimStakingRewardsFlowDefinition(request: ClaimStakingRewardsRequest) {
	return {
		title: 'Claim Staking Rewards',
		getSteps: () => getClaimStakingRewardsSteps(request),
		getSuccessMessage: () => 'Successfully claimed staking rewards',
		getBackLink: (): TxFlowLink => ({ path: 'stake/', label: 'Back to Stake' }),
		getSuccessLink: (): TxFlowLink => ({ path: 'stake/', label: 'View Stake' })
	};
}
