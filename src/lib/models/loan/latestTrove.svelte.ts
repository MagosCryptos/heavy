// A trove's state as TroveManager says it now. Create during component
// initialisation.

import { getLatestTroveData } from '#lib/internals/troves/troveData.js';
import type { BranchId } from '#lib/types/index.js';
import { derivedQuery } from '#lib/utils/reactive/web3Query.svelte.js';

/**
 * The trove's latest on-chain state, read while there is a trove, keyed by
 * its ids. A refresh keeps the last read up while a newer one loads; another
 * trove clears it, and an earlier read of a trove is not shown on a visit back.
 */
export function latestTroveData(
	trove: () => { collateralIndex: BranchId; troveId: string } | null
) {
	return derivedQuery(
		() => {
			const loan = trove();
			if (!loan) return null;
			return {
				key: ['latestTrove', loan.collateralIndex, loan.troveId],
				read: () => getLatestTroveData(loan.collateralIndex, BigInt(loan.troveId))
			};
		},
		// What the chain said of a trove before is never its debt now
		{ label: 'fetch latest trove debt', forgetUnshown: true }
	);
}

/** A read made now, for a check as a transaction starts: the value above may be older */
export { getLatestTroveData as readLatestTroveData };
