// V2-Legacy recipes (src/config/legacy.ts): close a loan, withdraw the
// Stability Pool deposits, unstake the LQTY. Upstream's legacyCloseLoanPosition,
// legacyEarnWithdrawAll and legacyUnstakeAll, with each close routed by the
// trove's remove manager (decision P2) instead of always through the
// branch's leverage zapper, which reverts for both legacy ETH troves.

import { readContracts } from '#lib/web3state/index.js';
import { encodeFunctionData, isAddressEqual, type Abi } from 'viem';
import {
	BorrowerOperations,
	Governance,
	LeverageLSTZapper,
	LeverageWETHZapper,
	StabilityPool
} from '#lib/internals/abi/index.js';
import { LEGACY } from '../../../config/legacy.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import { requireResults } from '#lib/internals/web3/results.js';
import { LegacyRefusal, legacyCloseBlocker } from '#lib/internals/protocol/rules.js';
import { readLegacyClose } from '#lib/internals/legacy/positions.js';
import { sendChecked } from './write.js';
import { VOTE_GAS_HEADROOM } from './governance.js';
import { approvalSteps } from './approvals.js';
import { defineRecipe } from './defineRecipe.js';
import type {
	LegacyCloseTroveRequest,
	LegacyEarnWithdrawRequest,
	LegacyUnstakeRequest,
	RecipeLink
} from './types.js';
import type { Web3FlowStepOptions } from '#lib/web3state/index.js';

const legacyLink = (label: string): RecipeLink => ({ path: 'legacy/', label });

export async function getLegacyCloseTroveSteps(
	request: LegacyCloseTroveRequest
): Promise<Web3FlowStepOptions[]> {
	const troveId = BigInt(request.troveId);
	const { trove, owner, boldBalance, borrowerOperations } = await readLegacyClose(
		request.branchId,
		troveId,
		request.account
	);
	if (!isAddressEqual(owner, request.account)) {
		throw new LegacyRefusal('This loan belongs to another account.');
	}
	const blocker = legacyCloseBlocker(trove, boldBalance);
	if (blocker) throw new LegacyRefusal(blocker);

	const steps: Web3FlowStepOptions[] = [];

	if (trove.close.kind === 'zapper') {
		const { zapper } = trove.close;
		// The zapper pulls the whole debt with transferFrom, interest included
		// up to the closing block: 10% headroom, as the current close does
		const approveAmount = trove.debt + trove.debt / 10n;
		steps.push(
			...(await approvalSteps({
				id: 'approveLegacyBold',
				label: 'Approve legacy BOLD',
				token: LEGACY.BOLD_TOKEN,
				account: request.account,
				spender: zapper,
				amount: approveAmount
			}))
		);
		steps.push({
			id: 'closeLegacyTrove',
			label: 'Close loan',
			send: () =>
				sendChecked({
					address: zapper,
					abi: request.branchId === 0 ? LeverageWETHZapper : LeverageLSTZapper,
					account: request.account,
					functionName: 'closeTroveToRawETH',
					args: [troveId]
				})
		});
		return steps;
	}

	// No remove manager: BorrowerOperations burns the debt from the owner,
	// with no allowance, and pays out the branch's collateral token
	steps.push({
		id: 'closeLegacyTrove',
		label: request.branchId === 0 ? 'Close loan (collateral as WETH)' : 'Close loan',
		send: () =>
			sendChecked({
				address: borrowerOperations,
				abi: BorrowerOperations,
				account: request.account,
				functionName: 'closeTrove',
				args: [troveId]
			})
	});
	return steps;
}

export const legacyCloseTroveRecipe = defineRecipe<LegacyCloseTroveRequest>({
	title: 'Close Legacy Loan',
	invalidates: ['legacy', 'balances'],
	getSteps: getLegacyCloseTroveSteps,
	getSuccessMessage: (request) =>
		`Closed your legacy ${LEGACY.BRANCHES[request.branchId].name} loan`,
	getBackLink: () => legacyLink('Back to Legacy Positions'),
	getSuccessLink: () => legacyLink('View Legacy Positions')
});

/**
 * One withdrawal per pool, each of the whole deposit with its gains. The
 * deposit is read now; the pool caps a withdrawal at what is left.
 */
export async function getLegacyEarnWithdrawSteps(
	request: LegacyEarnWithdrawRequest
): Promise<Web3FlowStepOptions[]> {
	const reads = requireResults(
		await readContracts(wagmiConfig, {
			allowFailure: true,
			contracts: request.branchIds.flatMap((branchId) =>
				(
					[
						'getCompoundedBoldDeposit',
						'getDepositorCollGain',
						'getDepositorYieldGainWithPending'
					] as const
				).map((functionName) => ({
					address: LEGACY.BRANCHES[branchId].STABILITY_POOL,
					abi: StabilityPool as Abi,
					functionName,
					args: [request.account]
				}))
			)
		}),
		'legacy stability pool deposits'
	) as bigint[];

	const steps = request.branchIds
		.map((branchId, i) => ({
			branchId,
			deposit: reads[3 * i]!,
			gains: reads[3 * i + 1]! + reads[3 * i + 2]!
		}))
		// A deposit liquidations used up still pays its gains out on a
		// withdrawal of 0
		.filter(({ deposit, gains }) => deposit > 0n || gains > 0n)
		.map(({ branchId, deposit }) => ({
			id: `withdrawLegacySp${branchId}`,
			label: `Withdraw from the legacy ${LEGACY.BRANCHES[branchId].name} pool`,
			send: () =>
				sendChecked({
					address: LEGACY.BRANCHES[branchId].STABILITY_POOL,
					abi: StabilityPool,
					account: request.account,
					functionName: 'withdrawFromSP',
					args: [deposit, true]
				})
		}));
	if (steps.length === 0) throw new LegacyRefusal('There is no legacy deposit left to withdraw.');
	return steps;
}

export const legacyEarnWithdrawRecipe = defineRecipe<LegacyEarnWithdrawRequest>({
	title: 'Withdraw Legacy Deposits',
	invalidates: ['legacy', 'balances'],
	getSteps: getLegacyEarnWithdrawSteps,
	getSuccessMessage: () => 'Withdrew your legacy Stability Pool deposits',
	getBackLink: () => legacyLink('Back to Legacy Positions'),
	getSuccessLink: () => legacyLink('View Legacy Positions')
});

/**
 * The calls that unstake all of a legacy stake in one transaction: reset
 * its votes, then withdraw. resetAllocations' checkAll makes the call
 * revert if any allocation survives the reset.
 */
function legacyUnstakeCalls(votedInitiatives: readonly `0x${string}`[], staked: bigint) {
	const calls: `0x${string}`[] = [];
	if (votedInitiatives.length > 0) {
		calls.push(
			encodeFunctionData({
				abi: Governance,
				functionName: 'resetAllocations',
				args: [[...votedInitiatives], true]
			})
		);
	}
	calls.push(encodeFunctionData({ abi: Governance, functionName: 'withdrawLQTY', args: [staked] }));
	return calls;
}

export async function getLegacyUnstakeSteps(
	request: LegacyUnstakeRequest
): Promise<Web3FlowStepOptions[]> {
	const [userState, ...allocations] = requireResults(
		await readContracts(wagmiConfig, {
			allowFailure: true,
			contracts: [
				{
					address: LEGACY.GOVERNANCE,
					abi: Governance as Abi,
					functionName: 'userStates',
					args: [request.account]
				},
				...LEGACY.INITIATIVES.map((initiative) => ({
					address: LEGACY.GOVERNANCE,
					abi: Governance as Abi,
					functionName: 'lqtyAllocatedByUserToInitiative',
					args: [request.account, initiative]
				}))
			]
		}),
		'legacy stake'
	) as (readonly bigint[])[];
	const [unallocated, , allocated] = userState!;
	const staked = unallocated! + allocated!;
	if (staked === 0n) throw new LegacyRefusal('There is no legacy LQTY left to unstake.');

	const voted = allocations.map(([vote, , veto]) => vote! + veto!);
	if (voted.reduce((sum, v) => sum + v, 0n) !== allocated) {
		throw new LegacyRefusal(
			'Some of this stake votes on an initiative this app doesn’t know, so it can’t reset the votes to unstake it.'
		);
	}
	const votedInitiatives = LEGACY.INITIATIVES.filter((_, i) => voted[i]! > 0n);

	return [
		{
			id: 'unstakeLegacyLqty',
			label: votedInitiatives.length > 0 ? 'Reset votes and unstake' : 'Unstake',
			// Resetting votes runs each initiative's hook, whose gas the estimate
			// can miss by more than the usual headroom, as the current unstake's
			send: () =>
				sendChecked(
					{
						address: LEGACY.GOVERNANCE,
						abi: Governance,
						account: request.account,
						functionName: 'multiDelegateCall',
						args: [legacyUnstakeCalls(votedInitiatives, staked)]
					},
					votedInitiatives.length > 0 ? { minGasHeadroom: VOTE_GAS_HEADROOM } : {}
				)
		}
	];
}

export const legacyUnstakeRecipe = defineRecipe<LegacyUnstakeRequest>({
	title: 'Unstake Legacy LQTY',
	invalidates: ['legacy', 'balances'],
	getSteps: getLegacyUnstakeSteps,
	getSuccessMessage: () => 'Unstaked your legacy LQTY',
	getBackLink: () => legacyLink('Back to Legacy Positions'),
	getSuccessLink: () => legacyLink('View Legacy Positions')
});
