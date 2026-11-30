// A trove's state as TroveManager says it now. Create during component
// initialisation.

import { getLatestTroveData } from '#lib/internals/troves/troveData.js';
import type { BranchId } from '#lib/types/index.js';
import { Web3Value } from '#lib/query/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * The trove's latest on-chain state, read while there is a trove, keyed by
 * its ids, and again once a block while it is shown: interest adds to the
 * debt at every block. The last read stays up while a newer one loads;
 * another trove clears it, and an earlier read of a trove is not shown on a
 * visit back.
 */
export function latestTroveData(
	trove: () => { collateralIndex: BranchId; troveId: string } | null
) {
	return new Web3Value({
		label: 'fetch latest trove debt',
		every: BLOCK_TIME_MS,
		// What the chain said of a trove before is never its debt now
		forgetUnshown: true,
		source: () => {
			const loan = trove();
			if (!loan) return null;
			return {
				key: ['latestTrove', loan.collateralIndex, loan.troveId],
				read: () => getLatestTroveData(loan.collateralIndex, BigInt(loan.troveId))
			};
		}
	});
}

/** A read made now, for a check as a transaction starts: the value above may be older */
export { getLatestTroveData as readLatestTroveData };
