import { getBranchContract } from '#lib/internals/web3/index.js';
import { isWethBranch } from '#lib/internals/web3/env.js';
import { LeverageLSTZapper } from '#lib/internals/abi/index.js';
import type { BranchId } from '#lib/types/index.js';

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
		abi: zapper.abi as typeof LeverageLSTZapper
	};
}
