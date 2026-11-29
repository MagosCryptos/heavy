// The one read of a delegate's figures (its rate, fee and limits) that two
// resources share under one key: the rate page's, of the delegate a loan is
// with, and the delegate modal's, of a pasted address. A paste of the
// delegate the loan is with shows what the rate page read at once. Both read
// the address lowercased, as the chain read and the subgraph give it, so the
// shared value is the same whichever read it first.

import { delegates } from '#lib/stores/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

/** The key and read of a Web3Resource's `source` */
export function delegateFigures(branchId: BranchId, address: Address) {
	const manager = address.toLowerCase() as Address;
	return {
		key: ['delegate', branchId, manager],
		read: () => delegates.fetchDelegate(branchId, manager)
	};
}
