// What the loan page reads from the chain about the loan on screen, apart from
// the troves state object: the collateral a liquidation left for the account, and
// whether the leverage zapper can act on the trove. Create during component
// initialisation.

import { readCollateralSurplus } from '#lib/internals/troves/collSurplus.js';
import { isLeverageZapperReceiver } from '#lib/internals/troves/zapper.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { Web3Value } from '#lib/web3state/index.js';

/** Collateral left over from a liquidation on the branch, held for the account; null while none is asked for */
export function valueOfCollateralSurplus(
	source: () => { branchId: BranchId; account: Address } | null
): Web3Value<bigint> {
	return new Web3Value({
		label: 'read collateral surplus',
		read: readCollateralSurplus,
		of: () => {
			const wanted = source();
			return wanted ? [wanted.branchId, wanted.account] : null;
		}
	});
}

/** Whether the leverage zapper is the trove's receiver, so it can lever or close it; null while none is asked for */
export function valueOfLeverageZapperCanAct(
	source: () => { branchId: BranchId; troveId: string } | null
): Web3Value<boolean> {
	return new Web3Value({
		label: 'read whether the leverage zapper can lever the trove',
		read: isLeverageZapperReceiver,
		of: () => {
			const wanted = source();
			return wanted ? [wanted.branchId, BigInt(wanted.troveId)] : null;
		}
	});
}
