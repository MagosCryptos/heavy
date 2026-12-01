// A trove's state as TroveManager says it now. Create during component
// initialisation.

import { getLatestTroveData, type LatestTroveData } from '#lib/internals/troves/troveData.js';
import type { BranchId } from '#lib/types/index.js';
import { Web3Value } from '#lib/web3state/index.js';

/**
 * The trove's latest on-chain state, read while there is a trove, keyed by
 * its ids, and again once a block while it is shown: interest adds to the
 * debt at every block. The last read stays up while a newer one loads;
 * another trove clears it, and an earlier read of a trove is not shown on a
 * visit back.
 */
export function valueOfLatestTroveData(
	trove: () => { collateralIndex: BranchId; troveId: string } | null
): Web3Value<LatestTroveData> {
	return new Web3Value({
		label: 'fetch latest trove debt',
		// What the chain said of a trove before is never its debt now
		forgetUnshown: true,
		read: getLatestTroveData,
		of: () => {
			const loan = trove();
			return loan ? [loan.collateralIndex, BigInt(loan.troveId)] : null;
		}
	});
}
