// A trove looked up by the id a user types, for one the chain-only listing
// missed (troves/chainIndex.ts). Trove ids are hashes, so an id names a
// trove on at most one branch; the branch is the one whose TroveManager
// knows it.

import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '#lib/web3state/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { isLiveStatus, sameAddress } from './chainIndex.js';
import type { Address, BranchId } from '#lib/types/index.js';

export type TroveLookup =
	| { kind: 'found'; branchId: BranchId; troveId: bigint }
	| { kind: 'invalid' }
	| { kind: 'notFound' }
	| { kind: 'closed' }
	| { kind: 'notYours' };

/** A trove id typed as hex (0x…) or decimal, or null */
export function parseTroveId(text: string): bigint | null {
	const value = text.trim();
	if (!/^0x[0-9a-f]+$/i.test(value) && !/^[0-9]+$/.test(value)) return null;
	const id = BigInt(value);
	return id > 0n && id < 2n ** 256n ? id : null;
}

/** Where the trove `idText` names is, and whether `owner` holds it */
export async function findTroveById(idText: string, owner: Address): Promise<TroveLookup> {
	const troveId = parseTroveId(idText);
	if (troveId === null) return { kind: 'invalid' };

	const statuses = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: BRANCHES.map((b) => ({
			...getBranchContract(b.id, 'TroveManager'),
			functionName: 'getTroveStatus' as const,
			args: [troveId] as const
		}))
	});
	const live = BRANCHES.filter((_, i) => isLiveStatus(Number(statuses[i]))).map((b) => b.id);
	if (live.length === 0) {
		return statuses.some((s) => Number(s) !== 0) ? { kind: 'closed' } : { kind: 'notFound' };
	}

	const owners = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: live.map((branchId) => ({
			...getBranchContract(branchId, 'TroveNFT'),
			functionName: 'ownerOf' as const,
			args: [troveId] as const
		}))
	});
	const branchId = live.find((_, i) => {
		const nftOwner = owners[i];
		return nftOwner !== undefined && sameAddress(nftOwner, owner);
	});
	return branchId === undefined ? { kind: 'notYours' } : { kind: 'found', branchId, troveId };
}
