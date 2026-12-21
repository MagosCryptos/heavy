// An account's positions on Liquity V2-Legacy (src/config/legacy.ts), read
// from the chain: troves, Stability Pool deposits, staked LQTY and legacy
// BOLD. Upstream lists troves from a snapshot file and leaves out the ones
// without debt; there are few enough to enumerate, and a trove without debt
// can still hold collateral.

import { readContracts } from '#lib/web3state/index.js';
import { erc20Abi, isAddressEqual, type Abi } from 'viem';
import {
	BorrowerOperations,
	Governance,
	StabilityPool,
	TroveManager,
	TroveNFT
} from '#lib/internals/abi/index.js';
import { LEGACY, type LegacyBranchId } from '../../../config/legacy.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import { requireResults } from '#lib/internals/web3/results.js';
import { legacyCloseRoute, type LegacyTrove } from '#lib/internals/protocol/rules.js';
import type { Address } from '#lib/types/index.js';

interface LegacyBranchState {
	borrowerOperations: Address;
	troveNFT: Address;
	/** Troves still open on the branch, zombies included */
	troveCount: bigint;
	shutDown: boolean;
}

interface LegacyStake {
	/** Allocated and unallocated LQTY */
	staked: bigint;
	allocated: bigint;
	/** The legacy initiatives the stake votes or vetoes on */
	votedInitiatives: Address[];
	/**
	 * Whether its votes on the known legacy initiatives add up to all it has
	 * allocated: only then does resetting them free the whole stake to withdraw
	 */
	allocationsKnown: boolean;
}

export interface LegacyPositions {
	branches: LegacyBranchState[];
	troves: LegacyTrove[];
	spDeposits: { branchId: LegacyBranchId; deposit: bigint; collGain: bigint; yieldGain: bigint }[];
	stake: LegacyStake;
	boldBalance: bigint;
}

export function hasLegacyPositions(positions: LegacyPositions): boolean {
	return (
		positions.troves.length > 0 || positions.spDeposits.length > 0 || positions.stake.staked > 0n
	);
}

// Contract arrays below widen the abi to break viem's excessively deep type
// instantiation over mapped spreads; results are cast where they're used
type Call = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] };

async function read(contracts: Call[], label: string): Promise<unknown[]> {
	if (contracts.length === 0) return [];
	return requireResults(await readContracts(wagmiConfig, { contracts, allowFailure: true }), label);
}

/**
 * Everything the account holds on V2-Legacy. A failed read throws, rather
 * than showing a position as absent.
 */
export async function readLegacyPositions(account: Address): Promise<LegacyPositions> {
	const contracts = LEGACY.BRANCHES;
	const branchIds = LEGACY.BRANCHES.map((_, i) => i as LegacyBranchId);

	// Per branch: trove count, shutdown, the account's deposit and gains and
	// the collateral it left stashed; then legacy BOLD, the stake and its votes
	const perBranch = 6;
	const first = await read(
		[
			...LEGACY.BRANCHES.flatMap((b) => [
				{ address: b.TROVE_MANAGER, abi: TroveManager as Abi, functionName: 'getTroveIdsCount' },
				{ address: b.TROVE_MANAGER, abi: TroveManager as Abi, functionName: 'shutdownTime' },
				...(
					[
						'getCompoundedBoldDeposit',
						'getDepositorCollGain',
						'getDepositorYieldGainWithPending',
						'stashedColl'
					] as const
				).map((functionName) => ({
					address: b.STABILITY_POOL,
					abi: StabilityPool as Abi,
					functionName,
					args: [account]
				}))
			]),
			{
				address: LEGACY.BOLD_TOKEN,
				abi: erc20Abi as Abi,
				functionName: 'balanceOf',
				args: [account]
			},
			{
				address: LEGACY.GOVERNANCE,
				abi: Governance as Abi,
				functionName: 'userStates',
				args: [account]
			},
			...LEGACY.INITIATIVES.map((initiative) => ({
				address: LEGACY.GOVERNANCE,
				abi: Governance as Abi,
				functionName: 'lqtyAllocatedByUserToInitiative',
				args: [account, initiative]
			}))
		],
		'legacy positions'
	);

	const branches: LegacyBranchState[] = branchIds.map((i) => ({
		borrowerOperations: contracts[i]!.BORROWER_OPERATIONS,
		troveNFT: contracts[i]!.TROVE_NFT,
		troveCount: first[i * perBranch] as bigint,
		shutDown: (first[i * perBranch + 1] as bigint) > 0n
	}));
	const spDeposits = branchIds
		.map((i) => ({
			branchId: i,
			deposit: first[i * perBranch + 2] as bigint,
			// The gain of the deposit and what a withdrawal that did not claim
			// left stashed, which stays when the deposit is gone: the pool pays
			// both, and the stash was read by nothing
			collGain: (first[i * perBranch + 3] as bigint) + (first[i * perBranch + 5] as bigint),
			yieldGain: first[i * perBranch + 4] as bigint
		}))
		// A deposit liquidations used up can still hold gains to claim, and an
		// account that took its deposit out can still hold a stash
		.filter((d) => d.deposit > 0n || d.collGain > 0n || d.yieldGain > 0n);

	const rest = first.slice(branchIds.length * perBranch);
	const boldBalance = rest[0] as bigint;
	const [unallocatedLQTY, , allocatedLQTY] = rest[1] as readonly bigint[];
	const votes = rest.slice(2) as (readonly bigint[])[];
	const voted = votes.map(([voteLQTY, , vetoLQTY]) => voteLQTY! + vetoLQTY!);
	const stake: LegacyStake = {
		staked: unallocatedLQTY! + allocatedLQTY!,
		allocated: allocatedLQTY!,
		votedInitiatives: LEGACY.INITIATIVES.filter((_, i) => voted[i]! > 0n),
		allocationsKnown: voted.reduce((sum, v) => sum + v, 0n) === allocatedLQTY
	};

	return { branches, troves: await readTroves(account, branches), spDeposits, stake, boldBalance };
}

/** The account's troves on every legacy branch that still hold debt or collateral */
async function readTroves(account: Address, branches: LegacyBranchState[]): Promise<LegacyTrove[]> {
	const slots = branches.flatMap((b, branchId) =>
		Array.from({ length: Number(b.troveCount) }, (_, index) => ({
			branchId: branchId as LegacyBranchId,
			index
		}))
	);
	const ids = (await read(
		slots.map((s) => ({
			address: LEGACY.BRANCHES[s.branchId].TROVE_MANAGER,
			abi: TroveManager as Abi,
			functionName: 'getTroveFromTroveIdsArray',
			args: [BigInt(s.index)]
		})),
		'legacy trove ids'
	)) as bigint[];
	const owners = (await read(
		slots.map((s, i) => ({
			address: branches[s.branchId]!.troveNFT,
			abi: TroveNFT as Abi,
			functionName: 'ownerOf',
			args: [ids[i]]
		})),
		'legacy trove owners'
	)) as Address[];

	const mine = slots
		.map((s, i) => ({ branchId: s.branchId, troveId: ids[i]! }))
		.filter((_, i) => isAddressEqual(owners[i]!, account));
	const details = await read(
		mine.flatMap((t) => [
			{
				address: LEGACY.BRANCHES[t.branchId].TROVE_MANAGER,
				abi: TroveManager as Abi,
				functionName: 'getLatestTroveData',
				args: [t.troveId]
			},
			{
				address: LEGACY.BRANCHES[t.branchId].TROVE_MANAGER,
				abi: TroveManager as Abi,
				functionName: 'getTroveStatus',
				args: [t.troveId]
			},
			{
				address: branches[t.branchId]!.borrowerOperations,
				abi: BorrowerOperations as Abi,
				functionName: 'removeManagerReceiverOf',
				args: [t.troveId]
			}
		]),
		'legacy troves'
	);

	return mine
		.map((t, i) => {
			const data = details[3 * i] as { entireDebt: bigint; entireColl: bigint };
			const [removeManager, receiver] = details[3 * i + 2] as readonly [Address, Address];
			const { troveCount, shutDown } = branches[t.branchId]!;
			return {
				...t,
				debt: data.entireDebt,
				coll: data.entireColl,
				status: Number(details[3 * i + 1]),
				shutDown,
				leftOnBranch: troveCount,
				close: legacyCloseRoute(t.branchId, troveCount, removeManager, receiver)
			};
		})
		.filter((t) => t.debt > 0n || t.coll > 0n);
}

export interface LegacyCloseState {
	trove: LegacyTrove;
	owner: Address;
	boldBalance: bigint;
	borrowerOperations: Address;
}

/** One legacy trove as a close needs it, read afresh */
export async function readLegacyClose(
	branchId: LegacyBranchId,
	troveId: bigint,
	account: Address
): Promise<LegacyCloseState> {
	const { TROVE_MANAGER: tm, TROVE_NFT, BORROWER_OPERATIONS } = LEGACY.BRANCHES[branchId];
	const [count, shutdownTime, owner, data, status, managerReceiver, boldBalance] = await read(
		[
			{ address: tm, abi: TroveManager as Abi, functionName: 'getTroveIdsCount' },
			{ address: tm, abi: TroveManager as Abi, functionName: 'shutdownTime' },
			{
				address: TROVE_NFT,
				abi: TroveNFT as Abi,
				functionName: 'ownerOf',
				args: [troveId]
			},
			{
				address: tm,
				abi: TroveManager as Abi,
				functionName: 'getLatestTroveData',
				args: [troveId]
			},
			{ address: tm, abi: TroveManager as Abi, functionName: 'getTroveStatus', args: [troveId] },
			{
				address: BORROWER_OPERATIONS,
				abi: BorrowerOperations as Abi,
				functionName: 'removeManagerReceiverOf',
				args: [troveId]
			},
			{
				address: LEGACY.BOLD_TOKEN,
				abi: erc20Abi as Abi,
				functionName: 'balanceOf',
				args: [account]
			}
		],
		'legacy loan'
	);
	const [removeManager, receiver] = managerReceiver as readonly [Address, Address];
	const { entireDebt, entireColl } = data as { entireDebt: bigint; entireColl: bigint };
	return {
		trove: {
			branchId,
			troveId,
			debt: entireDebt,
			coll: entireColl,
			status: Number(status),
			shutDown: (shutdownTime as bigint) > 0n,
			leftOnBranch: count as bigint,
			close: legacyCloseRoute(branchId, count as bigint, removeManager, receiver)
		},
		owner: owner as Address,
		boldBalance: boldBalance as bigint,
		borrowerOperations: BORROWER_OPERATIONS
	};
}
