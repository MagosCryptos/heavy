// The urgent redemption page's form: the BOLD typed in, the slippage allowed,
// the troves of the shut-down branch it is taken from (the best ones, or the
// ones picked by hand), and the request they make. The page kept all of it
// among its markup. Create it while the page initialises, as the effects
// inside need.

import { SvelteSet } from 'svelte/reactivity';
import type { Address, BranchId, CollateralSymbol } from '#lib/types/index.js';
import type { UrgentRedemptionRequest } from '#lib/transactions/types.js';
import { prices, wallet } from '#lib/stores/index.js';
import {
	URGENT_SLIPPAGE_DEFAULT_PERCENT,
	URGENT_SLIPPAGE_MAX_PERCENT,
	URGENT_SLIPPAGE_MIN_PERCENT,
	addICRToTroves,
	calculateMinCollateral,
	calculateRedemptionOutput,
	clampUrgentSlippage,
	selectOptimalTroves,
	selectTrovesById,
	sortByRedeemableValue
} from '#lib/internals/protocol/rules.js';
import { poll, BLOCK_TIME_MS } from '#lib/utils/reactive/poll.js';
import { RedeemAmount } from './redeemAmount.svelte.js';
import { redeemableTroves } from './redemptionSimulator.svelte.js';

// Balance and troves are read again once a block while the page is open
// (reference-frontend parity)
const REFRESH_MS = BLOCK_TIME_MS;

export class UrgentRedemption {
	/** The BOLD typed in, and the wallet's balance it is checked against */
	readonly input = new RedeemAmount();

	/** The slippage field as typed, in percent; `slippage` is what it is clamped to */
	slippagePercent = $state(URGENT_SLIPPAGE_DEFAULT_PERCENT);
	/** The slippage field's range, in percent */
	readonly slippageRange = {
		min: URGENT_SLIPPAGE_MIN_PERCENT,
		max: URGENT_SLIPPAGE_MAX_PERCENT
	};
	readonly slippage = $derived(clampUrgentSlippage(this.slippagePercent));

	/** Whether the troves are picked by hand rather than the best ones taken */
	manual = $state(false);
	/** The troves picked by hand; the selection table adds and removes in place */
	readonly selected = new SvelteSet<bigint>();

	readonly #branch: () => { branchId: BranchId; symbol: CollateralSymbol } | null;
	// A refresh keeps the list until the new one lands (and keeps it if the
	// refresh fails); a branch switch clears it, so one branch's troves are
	// never offered for selection under another branch's tab
	readonly #redeemable: ReturnType<typeof redeemableTroves>;

	/** The branch redeemed against, which the page chooses among the shut-down ones */
	constructor(branch: () => { branchId: BranchId; symbol: CollateralSymbol } | null) {
		this.#branch = branch;
		this.#redeemable = redeemableTroves(() => this.#branch()?.branchId);

		$effect(() =>
			poll(() => {
				this.input.balance.refresh();
				this.#redeemable.refresh();
			}, REFRESH_MS)
		);
	}

	/** The branch's redeemable troves as last read */
	readonly troves = $derived.by(() => this.#redeemable.current ?? []);
	readonly trovesState = $derived.by(() =>
		this.#redeemable.loading ? 'loading' : this.#redeemable.failed ? 'error' : 'idle'
	);

	/** The collateral's price, 0n while unknown, and nothing is quoted then */
	readonly price = $derived.by(() => {
		const branch = this.#branch();
		return branch ? (prices.getRawPrice(branch.symbol) ?? 0n) : 0n;
	});

	readonly #withICR = $derived(addICRToTroves(this.troves, this.price));

	/** The troves best first, as the selection table lists them */
	readonly sortedTroves = $derived(sortByRedeemableValue(this.#withICR, this.price));

	readonly selection = $derived(
		this.manual
			? selectTrovesById(this.#withICR, this.selected, this.input.amount, this.price)
			: selectOptimalTroves(this.#withICR, this.input.amount, this.price)
	);
	readonly output = $derived(
		calculateRedemptionOutput(
			this.selection.selectedTroves,
			this.selection.actualBoldToRedeem,
			this.price
		)
	);
	/** The least collateral the transaction accepts, the slippage under what the troves pay */
	readonly minCollateral = $derived(
		calculateMinCollateral(this.output.collateral, this.slippage.fraction)
	);

	/**
	 * Whether it may be sent: a connected wallet holding the BOLD, a branch with
	 * a price, troves to redeem against and a floor above nothing
	 */
	readonly isValid = $derived.by(
		() =>
			wallet.isConnected &&
			this.#branch() !== null &&
			this.selection.selectedTroves.length > 0 &&
			this.selection.actualBoldToRedeem > 0n &&
			this.minCollateral > 0n &&
			this.price > 0n &&
			this.input.balance.current !== null &&
			this.selection.actualBoldToRedeem <= this.input.balance.current
	);

	/** Pick by hand, starting from the troves taken now */
	enterManual() {
		this.selected.clear();
		for (const trove of this.selection.selectedTroves) this.selected.add(trove.troveId);
		this.manual = true;
	}

	/** Take the best troves again */
	exitManual() {
		this.manual = false;
		this.selected.clear();
	}

	/** After a redemption was confirmed: the amount is spent and so are the picks */
	reset() {
		this.input.reset();
		this.exitManual();
	}

	/** What to send, or null when it can't be sent */
	request(account: Address): UrgentRedemptionRequest | null {
		const branch = this.#branch();
		if (!branch || !this.isValid) return null;
		return {
			flowId: 'urgentRedemption',
			account,
			branchId: branch.branchId,
			boldAmount: this.selection.actualBoldToRedeem,
			troveIds: this.selection.selectedTroves.map((t) => t.troveId),
			minCollateral: this.minCollateral
		};
	}
}
