// Picking the owner index for a new trove

import { readContracts } from '#lib/web3state/index.js';
import { encodeAbiParameters, keccak256 } from 'viem';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

// TroveManager.Status.nonExistent
const STATUS_NON_EXISTENT = 0;

// Indexes checked per batched read, and how far to look before giving up
const WINDOW = 8;
const MAX_INDEX = 64;

/**
 * The id of the trove a zapper opens for `owner` at `ownerIndex`.
 *
 * The zapper passes keccak(owner, ownerIndex) to BorrowerOperations as the
 * index (BaseZapper._getTroveIndex), and BorrowerOperations derives the id
 * from its caller, the owner and that index (keccak(zapper, owner, index)).
 */
export function getZapperTroveId(zapper: Address, owner: Address, ownerIndex: bigint): bigint {
	const index = keccak256(
		encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [owner, ownerIndex])
	);
	return BigInt(
		keccak256(
			encodeAbiParameters(
				[{ type: 'address' }, { type: 'address' }, { type: 'uint256' }],
				[zapper, owner, BigInt(index)]
			)
		)
	);
}

/**
 * The id of the trove `owner` opens at `ownerIndex` by calling
 * BorrowerOperations itself (keccak(caller, owner, index), the caller being
 * the owner).
 */
export function getDirectTroveId(owner: Address, ownerIndex: bigint): bigint {
	return BigInt(
		keccak256(
			encodeAbiParameters(
				[{ type: 'address' }, { type: 'address' }, { type: 'uint256' }],
				[owner, owner, ownerIndex]
			)
		)
	);
}

/**
 * The lowest owner index whose trove id has never been used on this branch.
 *
 * Any status but nonExistent makes the open revert with TroveExists, a
 * closed or liquidated trove included, so an owner who has ever opened a
 * trove through this zapper (here or in another frontend) can't start at 0.
 */
export async function findFreeOwnerIndex(
	branchId: BranchId,
	zapper: Address,
	owner: Address
): Promise<number> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	for (let start = 0; start < MAX_INDEX; start += WINDOW) {
		const indexes = Array.from({ length: WINDOW }, (_, i) => start + i);
		const statuses = await readContracts(wagmiConfig, {
			allowFailure: false,
			contracts: indexes.map((i) => ({
				...troveManager,
				functionName: 'getTroveStatus' as const,
				args: [getZapperTroveId(zapper, owner, BigInt(i))] as const
			}))
		});
		const free = statuses.findIndex((status) => Number(status) === STATUS_NON_EXISTENT);
		if (free !== -1) return start + free;
	}

	throw new Error(`No free trove index below ${MAX_INDEX} for this account on this branch.`);
}
