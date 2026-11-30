// What the loan page reads from the chain about the loan on screen, apart from
// the troves store: the collateral a liquidation left for the account, and
// whether the leverage zapper can act on the trove. Create during component
// initialisation.

import { readCollateralSurplus } from '#lib/internals/troves/collSurplus.js';
import { isLeverageZapperReceiver } from '#lib/internals/troves/zapper.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { Web3Value } from '#lib/query/index.js';

/** Collateral left over from a liquidation on the branch, held for the account; null while none is asked for */
export function collateralSurplus(source: () => { branchId: BranchId; account: Address } | null) {
	return new Web3Value({
		label: 'read collateral surplus',
		invalidatedBy: 'loans',
		retry: true,
		source: () => {
			const wanted = source();
			return wanted
				? {
						key: ['collSurplus', wanted.branchId, wanted.account],
						read: () => readCollateralSurplus(wanted.branchId, wanted.account)
					}
				: null;
		}
	});
}

/** Whether the leverage zapper is the trove's receiver, so it can lever or close it; null while none is asked for */
export function leverageZapperCanAct(source: () => { branchId: BranchId; troveId: string } | null) {
	return new Web3Value({
		label: 'read whether the leverage zapper can lever the trove',
		retry: true,
		source: () => {
			const wanted = source();
			return wanted
				? {
						key: ['zapperReceiver', wanted.branchId, wanted.troveId],
						read: () => isLeverageZapperReceiver(wanted.branchId, BigInt(wanted.troveId))
					}
				: null;
		}
	});
}
