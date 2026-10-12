// An account's positions on Liquity V2-Legacy (src/config/legacy.ts), read
// from the chain: troves, Stability Pool deposits, staked LQTY and legacy
// BOLD. Upstream lists troves from a snapshot file and leaves out the ones
// without debt; there are few enough to enumerate, and a trove without debt
// can still hold collateral.

import { readContracts } from '@wagmi/core';
import { erc20Abi, isAddressEqual, zeroAddress, type Abi } from 'viem';
import {
	BorrowerOperations,
	Governance,
	StabilityPool,
	TroveManager,
	TroveNFT
} from '#lib/abi/index.js';
import { LEGACY, type LegacyBranchId } from '../../config/legacy.js';
import { wagmiConfig } from '#lib/web3/index.js';
import { requireResults } from '#lib/web3/results.js';
import { formatAmount } from '#lib/utils/format.js';
import type { Address } from '#lib/types/index.js';

export interface LegacyBranchState {
	borrowerOperations: Address;
	troveNFT: Address;
	/** Troves still open on the branch, zombies included */
	troveCount: bigint;
	shutDown: boolean;
}

/**
 * How a legacy trove can be closed, if at all:
 * - zapper: through the zapper it was opened with, its remove manager and
 *   receiver, which pays the collateral out as ETH (or the LST plus ETH)
 * - borrowerOperations: directly, since it has no remove manager
 * - unknownManager: its remove manager is a contract this app doesn't know
 *   (decision P2: refused)
 * - lastTrove: the protocol won't close a branch's last trove until the
 *   branch shuts down (the TCR check or OnlyOneTroveLeft reverts)
 */
export type LegacyCloseRoute =
	| { kind: 'zapper'; zapper: Address }
	| { kind: 'borrowerOperations' }
	| { kind: 'unknownManager'; manager: Address }
	| { kind: 'lastTrove' };

export interface LegacyTrove {
	branchId: LegacyBranchId;
	troveId: bigint;
	debt: bigint;
	coll: bigint;
	/** TroveManager status: 1 active, 4 zombie */
	status: number;
	close: LegacyCloseRoute;
}

export interface LegacySpDeposit {
	branchId: LegacyBranchId;
	deposit: bigint;
	collGain: bigint;
	yieldGain: bigint;
}

export interface LegacyStake {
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
	spDeposits: LegacySpDeposit[];
	stake: LegacyStake;
	boldBalance: bigint;
}

export function hasLegacyPositions(positions: LegacyPositions): boolean {
	return (
		positions.troves.length > 0 || positions.spDeposits.length > 0 || positions.stake.staked > 0n
	);
}

/** The zappers a trove on this legacy branch may have been opened through */
export function legacyZappers(branchId: LegacyBranchId): Address[] {
	const branch = LEGACY.BRANCHES[branchId];
	return [branch.LEVERAGE_ZAPPER, ...branch.OTHER_ZAPPERS];
}

/** See LegacyCloseRoute */
export function legacyCloseRoute(
	branchId: LegacyBranchId,
	branch: Pick<LegacyBranchState, 'troveCount' | 'shutDown'>,
	removeManager: Address,
	receiver: Address
): LegacyCloseRoute {
	if (!branch.shutDown && branch.troveCount <= 1n) return { kind: 'lastTrove' };
	if (isAddressEqual(removeManager, zeroAddress)) return { kind: 'borrowerOperations' };
	const zapper = legacyZappers(branchId).find(
		(z) => isAddressEqual(z, removeManager) && isAddressEqual(z, receiver)
	);
	return zapper ? { kind: 'zapper', zapper } : { kind: 'unknownManager', manager: removeManager };
}

// Contract arrays below widen the abi to break viem's excessively deep type
// instantiation over mapped spreads; results are cast where they're used
type Call = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] };

async function read(contracts: Call[], label: string): Promise<unknown[]> {
	if (contracts.length === 0) return [];
	return requireResults(await readContracts(wagmiConfig, { contracts, allowFailure: true }), label);
}

let branchContracts: Promise<{ borrowerOperations: Address; troveNFT: Address }[]> | null = null;

/** Each legacy branch's BorrowerOperations and TroveNFT, read from its TroveManager once */
function readBranchContracts() {
	branchContracts ??= read(
		LEGACY.BRANCHES.flatMap((b) => [
			{ address: b.TROVE_MANAGER, abi: TroveManager as Abi, functionName: 'borrowerOperations' },
			{ address: b.TROVE_MANAGER, abi: TroveManager as Abi, functionName: 'troveNFT' }
		]),
		'legacy branch contracts'
	)
		.then((r) =>
			LEGACY.BRANCHES.map((_, i) => ({
				borrowerOperations: r[2 * i] as Address,
				troveNFT: r[2 * i + 1] as Address
			}))
		)
		.catch((error) => {
			branchContracts = null;
			throw error;
		});
	return branchContracts;
}

/**
 * Everything the account holds on V2-Legacy. A failed read throws, rather
 * than showing a position as absent.
 */
export async function readLegacyPositions(account: Address): Promise<LegacyPositions> {
	const contracts = await readBranchContracts();
	const branchIds = LEGACY.BRANCHES.map((_, i) => i as LegacyBranchId);

	// Per branch: trove count, shutdown, and the account's deposit and gains;
	// then legacy BOLD, the stake and its votes
	const perBranch = 5;
	const first = await read(
		[
			...LEGACY.BRANCHES.flatMap((b) => [
				{ address: b.TROVE_MANAGER, abi: TroveManager as Abi, functionName: 'getTroveIdsCount' },
				{ address: b.TROVE_MANAGER, abi: TroveManager as Abi, functionName: 'shutdownTime' },
				...(
					[
						'getCompoundedBoldDeposit',
						'getDepositorCollGain',
						'getDepositorYieldGainWithPending'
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
		...contracts[i]!,
		troveCount: first[i * perBranch] as bigint,
		shutDown: (first[i * perBranch + 1] as bigint) > 0n
	}));
	const spDeposits = branchIds
		.map((i) => ({
			branchId: i,
			deposit: first[i * perBranch + 2] as bigint,
			collGain: first[i * perBranch + 3] as bigint,
			yieldGain: first[i * perBranch + 4] as bigint
		}))
		// A deposit liquidations used up can still hold gains to claim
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
			return {
				...t,
				debt: data.entireDebt,
				coll: data.entireColl,
				status: Number(details[3 * i + 1]),
				close: legacyCloseRoute(t.branchId, branches[t.branchId]!, removeManager, receiver)
			};
		})
		.filter((t) => t.debt > 0n || t.coll > 0n);
}

/** A whole-sentence reason a legacy flow won't start, shown as it is */
export class LegacyRefusal extends Error {}

/** Why a legacy trove can't be closed from here, or null when it can */
export function legacyCloseBlocker(
	trove: Pick<LegacyTrove, 'branchId' | 'debt' | 'close'>,
	boldBalance: bigint
): string | null {
	switch (trove.close.kind) {
		case 'lastTrove':
			return `This is the last loan on the legacy ${LEGACY.BRANCHES[trove.branchId].name} branch. The protocol doesn't close a branch's last loan unless the branch has shut down.`;
		case 'unknownManager':
			return 'This loan was opened through a contract this app doesn\u2019t know, so it can\u2019t close it.';
	}
	if (boldBalance < trove.debt) {
		return `Closing it repays ${formatAmount(trove.debt)} legacy BOLD, and this account has ${formatAmount(boldBalance)}.`;
	}
	return null;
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
	const contracts = (await readBranchContracts())[branchId]!;
	const tm = LEGACY.BRANCHES[branchId].TROVE_MANAGER;
	const [count, shutdownTime, owner, data, status, managerReceiver, boldBalance] = await read(
		[
			{ address: tm, abi: TroveManager as Abi, functionName: 'getTroveIdsCount' },
			{ address: tm, abi: TroveManager as Abi, functionName: 'shutdownTime' },
			{
				address: contracts.troveNFT,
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
				address: contracts.borrowerOperations,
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
	const branch = { troveCount: count as bigint, shutDown: (shutdownTime as bigint) > 0n };
	return {
		trove: {
			branchId,
			troveId,
			debt: entireDebt,
			coll: entireColl,
			status: Number(status),
			close: legacyCloseRoute(branchId, branch, removeManager, receiver)
		},
		owner: owner as Address,
		boldBalance: boldBalance as bigint,
		borrowerOperations: contracts.borrowerOperations
	};
}
