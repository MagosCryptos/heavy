// What a loan tab's form reads of the loan on screen, which the four tabs'
// form models (adjust, close, rate, leverage) all started with: the layout's
// loan, the trove behind it, the price, and the flags the tabs gate on. Create
// the model that extends it while the page initialises.

import { prices } from '#lib/state/index.js';
import type { CollateralSymbol } from '#lib/types/index.js';
import type { LoanScope } from './loanView.js';

export class LoanTab {
	readonly #scope: () => LoanScope;

	/** The loan as the subgraph and the chain have it; null while none is loaded */
	readonly trove = $derived.by(() => this.#scope().trove);
	/** The loan as the pages show it (a placeholder while no trove is loaded) */
	readonly loan = $derived.by(() => this.#scope().loan);
	// The loan's ids, which name it in the keys of what is read for it
	readonly branchId = $derived(this.loan.branchId);
	readonly troveId = $derived(this.loan.troveId);
	/**
	 * Whether the loan's debt and collateral are from the last on-chain read.
	 * What sizes or checks a transaction from them waits for this.
	 */
	readonly liveFigures = $derived.by(() => this.#scope().liveFigures);
	/** Whether the leverage zapper can lever this loan; null while unknown */
	readonly leverable = $derived.by(() => this.#scope().leverable);
	/** Shown as a BOLD loan or as a Multiply position */
	readonly loanMode = $derived.by(() => this.#scope().mode);

	// The layout falls back to mock data when no trove is loaded — never
	// submit a transaction built from it
	readonly hasTrove = $derived(this.trove !== null);

	/** The collateral's live price; null without one, and then nothing is judged by it */
	readonly collateralPrice = $derived(
		prices.getPrice(this.loan.collateralSymbol as CollateralSymbol) ?? null
	);
	readonly hasPrice = $derived(this.collateralPrice !== null);
	/**
	 * The oracle's price as it was read (18 decimals, not rebuilt from the
	 * display float): what sizes a flash loan and judges a swap
	 */
	readonly collateralPriceWei = $derived(
		prices.getRawPrice(this.loan.collateralSymbol as CollateralSymbol) ?? null
	);

	// A redemption that took the debt under the minimum leaves the trove zombie:
	// the protocol treats it as inactive and rejects adjustments until the debt
	// is restored. null means the on-chain read hasn't landed yet; only a
	// confirmed true blocks a form.
	readonly isZombie = $derived(this.trove?.isZombie === true);

	constructor(scope: () => LoanScope) {
		this.#scope = scope;
	}
}
