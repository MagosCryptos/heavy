// The delegate picked in a form that can hand the rate to one (the open forms,
// the rate tab), with its figures as they are now, not as they were at the
// pick. A loan in a batch takes the batch's rate as the chain has it when the
// transaction lands, and the batch's manager may move that rate while the page
// is open. Create it while the page initialises: its value is then the page's.

import type { BranchId, Delegate } from '#lib/types/index.js';
import { Web3Value } from '#lib/web3state/index.js';
import { readDelegateFigures } from './delegateFigures.js';

export class PickedDelegate {
	#pick = $state<Delegate | null>(null);
	readonly #figures: Web3Value<Delegate | null>;

	constructor(branchId: () => BranchId) {
		this.#figures = new Web3Value({
			label: 'read the picked delegate',
			read: readDelegateFigures,
			of: () => (this.#pick === null ? null : [branchId(), this.#pick.address])
		});
	}

	/** The delegate as last read, or as it was picked until that read lands; null before a pick */
	get current(): Delegate | null {
		return this.#figures.current ?? this.#pick;
	}

	pick(delegate: Delegate) {
		this.#pick = delegate;
	}
}
