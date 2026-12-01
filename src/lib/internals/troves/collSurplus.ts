import { readContract } from '#lib/web3state/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

/**
 * The collateral a liquidation left for an account on a branch, claimable
 * from its CollSurplusPool. A failed read throws, it is not no surplus.
 */
export async function readCollateralSurplus(branchId: BranchId, account: Address): Promise<bigint> {
	const collSurplusPool = getBranchContract(branchId, 'CollSurplusPool');

	return readContract(wagmiConfig, {
		...collSurplusPool,
		functionName: 'getCollateral',
		args: [account]
	});
}
