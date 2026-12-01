// An account's troves found on the chain alone, for when the subgraph is
// down. TroveNFT isn't enumerable and eth_getLogs ranges are capped, so they
// come from two scans per branch:
// - the owner-index scan: the ids the owner's troves would have if opened
//   through the branch's leverage zapper (which opens Heavy's plain loans
//   too) or straight through BorrowerOperations, at owner indexes 0–11;
// - the sorted-list scan: every trove in SortedTroves, with its NFT's owner.
//   It misses zombies, which leave the list, and runs only when the first
//   scan found fewer troves than the account holds TroveNFTs.
// What neither finds is counted per branch, so the page can say so and take
// a trove id by hand. Live 2026-10-12: 200 of 204 live troves found, 183 of
// 186 owners complete.

import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContract, readContracts } from '#lib/web3state/index.js';
import { wagmiConfig, getBranchContract, getProtocolContract } from '#lib/internals/web3/index.js';
import { getDirectTroveId, getZapperTroveId } from '#lib/internals/troves/ownerIndex.js';
import { TROVE_STATUS_ACTIVE, TROVE_STATUS_ZOMBIE } from '#lib/internals/troves/troveData.js';
import type { Address, BranchId } from '#lib/types/index.js';

const OWNER_INDEX_COUNT = 12;
const SORTED_LIST_CHUNK = 500n;
// Bytes of calldata per multicall; ~900 ownerOf calls each
const OWNER_SCAN_BATCH_SIZE = 32_768;

export interface OwnerTrove {
	branchId: BranchId;
	troveId: bigint;
}

export interface OwnerTroves {
	troves: OwnerTrove[];
	/** TroveNFTs the account holds on each branch that neither scan found */
	missingByBranch: Record<BranchId, number>;
}

export const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The TroveManager statuses of a trove that still has its NFT */
export const isLiveStatus = (status: number) =>
	status === TROVE_STATUS_ACTIVE || status === TROVE_STATUS_ZOMBIE;

/** The troves `owner` holds, as far as the two scans find them */
export async function findOwnerTroves(owner: Address): Promise<OwnerTroves> {
	const perBranch = await Promise.all(
		BRANCHES.map(async (branch) => ({ branch, found: await findOnBranch(branch.id, owner) }))
	);
	const missingByBranch = {} as Record<BranchId, number>;
	const troves: OwnerTrove[] = [];
	for (const { branch, found } of perBranch) {
		missingByBranch[branch.id] = found.missing;
		for (const troveId of found.troveIds) troves.push({ branchId: branch.id, troveId });
	}
	return { troves, missingByBranch };
}

async function findOnBranch(
	branchId: BranchId,
	owner: Address
): Promise<{ troveIds: bigint[]; missing: number }> {
	const balance = await readContract(wagmiConfig, {
		...getBranchContract(branchId, 'TroveNFT'),
		functionName: 'balanceOf',
		args: [owner]
	});
	if (balance === 0n) return { troveIds: [], missing: 0 };

	const found = new Set(await scanOwnerIndexes(branchId, owner));
	if (BigInt(found.size) < balance) {
		for (const id of await scanSortedList(branchId, owner)) found.add(id);
	}
	return { troveIds: [...found], missing: Math.max(0, Number(balance) - found.size) };
}

/** Live troves at the ids the owner's own opens would have, still owned by them */
async function scanOwnerIndexes(branchId: BranchId, owner: Address): Promise<bigint[]> {
	const zapper = getBranchContract(branchId, 'LeverageWETHZapper').address;
	const candidates: bigint[] = [];
	for (let i = 0n; i < BigInt(OWNER_INDEX_COUNT); i++) {
		candidates.push(getZapperTroveId(zapper, owner, i), getDirectTroveId(owner, i));
	}

	const troveManager = getBranchContract(branchId, 'TroveManager');
	const statuses = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: candidates.map((id) => ({
			...troveManager,
			functionName: 'getTroveStatus' as const,
			args: [id] as const
		}))
	});
	const live = candidates.filter((_, i) => {
		return isLiveStatus(Number(statuses[i]));
	});
	if (live.length === 0) return [];

	// The NFT may have been passed on since
	const nft = getBranchContract(branchId, 'TroveNFT');
	const owners = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: live.map((id) => ({ ...nft, functionName: 'ownerOf' as const, args: [id] as const }))
	});
	return live.filter((_, i) => {
		const nftOwner = owners[i];
		return nftOwner !== undefined && sameAddress(nftOwner, owner);
	});
}

/** The troves in the branch's sorted list whose NFT the owner holds */
async function scanSortedList(branchId: BranchId, owner: Address): Promise<bigint[]> {
	const size = await readContract(wagmiConfig, {
		...getBranchContract(branchId, 'SortedTroves'),
		functionName: 'getSize'
	});

	const getter = getProtocolContract('MultiTroveGetter');
	const starts: bigint[] = [];
	for (let start = 0n; start < size; start += SORTED_LIST_CHUNK) starts.push(start);
	const chunks = await Promise.all(
		starts.map((start) =>
			readContract(wagmiConfig, {
				...getter,
				functionName: 'getMultipleSortedTroves',
				args: [BigInt(branchId), start, SORTED_LIST_CHUNK]
			})
		)
	);
	const ids = [...new Set(chunks.flat().map((t) => t.id))];
	if (ids.length === 0) return [];

	// A trove closed since the list was read has no NFT, and its ownerOf
	// reverts; only a read where every call failed is an error
	const nft = getBranchContract(branchId, 'TroveNFT');
	const owners = await readContracts(wagmiConfig, {
		batchSize: OWNER_SCAN_BATCH_SIZE,
		contracts: ids.map((id) => ({ ...nft, functionName: 'ownerOf' as const, args: [id] as const }))
	});
	if (owners.every((r) => r.status === 'failure')) {
		throw new Error('Failed to read trove owners', { cause: owners[0]?.error });
	}
	return ids.filter((_, i) => {
		const r = owners[i];
		return r?.status === 'success' && sameAddress(r.result, owner);
	});
}
