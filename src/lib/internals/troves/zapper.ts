import { getBranchContract } from '#lib/internals/web3/index.js';
import { isWethBranch } from '#lib/internals/web3/env.js';
import type { branchAbis } from '#lib/internals/web3/abis.js';
import type { BranchId } from '#lib/types/index.js';
import { isZapperTroveReceiver } from './troveData.js';

/**
 * Get the appropriate leverage zapper for a branch
 * - Branch 0 (ETH): LeverageWETHZapper
 * - Branch 1, 2 (LSTs): LeverageLSTZapper
 */
export function getLeverageZapper(branchId: BranchId) {
	const isEthBranch = isWethBranch(branchId);

	const zapper = isEthBranch
		? getBranchContract(branchId, 'LeverageWETHZapper')
		: getBranchContract(branchId, 'LeverageLSTZapper');

	// Both zapper ABIs declare identical signatures for every function the
	// flows call on it, but viem rejects the WETH|LST union for writeContract —
	// pin the type to one ABI. Type-only cast; the runtime object is
	// unchanged.
	return {
		address: zapper.address,
		abi: zapper.abi as typeof branchAbis.LeverageLSTZapper
	};
}

/**
 * Whether the branch's leverage zapper can lever, or close from collateral,
 * this trove. All three pay out through the zapper, which the contracts only
 * allow when the zapper is the trove's remove manager and receiver: true for
 * every trove a zapper opened, whether or not the subgraph flags it
 * mightBeLeveraged.
 */
export async function isLeverageZapperReceiver(
	branchId: BranchId,
	troveId: bigint
): Promise<boolean> {
	return isZapperTroveReceiver(branchId, troveId, getLeverageZapper(branchId).address);
}
