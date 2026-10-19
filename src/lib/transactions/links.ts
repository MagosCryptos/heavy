// Links from the transaction modal back into the app

import type { BranchId } from '#lib/types/index.js';
import { getBranch } from '#lib/web3/env.js';
import type { TxFlowLink } from './types.js';

type LoanPath = 'loan/' | 'loan/colldebt/' | 'loan/rate/' | 'loan/leverage/' | 'loan/close/';

/**
 * A link to the loan a request acts on. /loan picks its trove from these
 * params; a bare `loan/` link showed whichever loan the account listed
 * first, which could be another loan or one just closed.
 */
export function loanLink(
	path: LoanPath,
	loan: { branchId: BranchId; troveId: string },
	label: string
): TxFlowLink {
	return { path, search: `?coll=${loan.branchId}&trove=${loan.troveId}`, label };
}

/** Back to the stability pool page of the branch a request acts on */
export function earnLink(request: { branchId: BranchId }): TxFlowLink {
	return {
		path: `earn/${getBranch(request.branchId).symbol.toLowerCase()}/`,
		label: 'Back to Earn'
	};
}
