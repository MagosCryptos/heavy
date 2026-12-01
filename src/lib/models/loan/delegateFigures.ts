// A delegate's figures on a branch, as readers: the delegates state object's own
// reads, which wait for the list of known delegates to name them. The rate
// page's value of the delegate a loan is with and the delegate modal's of a
// pasted address are made from the first, and are one value for the same
// delegate, so a paste of that one shows at once.

import { delegates } from '#lib/state/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

/** One delegate's figures: null for an address that manages no batch on the branch */
export function readDelegateFigures(branchId: BranchId, address: Address) {
	return delegates.readDelegate(branchId, address.toLowerCase() as Address);
}

/** The figures of each of these delegates on the branch */
export function readDelegatesFigures(branchId: BranchId, addresses: Address[]) {
	return delegates.readDelegates(branchId, addresses);
}
