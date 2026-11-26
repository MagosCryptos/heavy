// A trove's state as TroveManager says it now. Create during component
// initialisation.

import { getLatestTroveData } from '#lib/internals/troves/troveData.js';
import type { BranchId } from '#lib/types/index.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';

/**
 * The trove's latest on-chain state, read while there is a trove. The last read
 * stays up while a newer one loads.
 */
export function latestTroveData(
	trove: () => { collateralIndex: BranchId; troveId: string } | null
) {
	return new DerivedResource(
		() => {
			const loan = trove();
			if (!loan) return null;
			return () => getLatestTroveData(loan.collateralIndex, BigInt(loan.troveId));
		},
		{ label: 'fetch latest trove debt', keepWhileLoading: true }
	);
}

/** A read made now, for a check as a transaction starts: the value above may be older */
export { getLatestTroveData as readLatestTroveData };
