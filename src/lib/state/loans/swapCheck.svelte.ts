// A leverage swap against the oracle, as each form that sends one reads it
// (Multiply's open, the Leverage tab, a close from collateral): the judgement
// of the quote on screen, and the user's acceptance of a swap that gives up
// enough to need one. The zapper swaps at whatever the pool quotes, and nothing
// on chain holds that to the oracle outside Safety Mode, so the form does.
// Create it while the page initialises: its $deriveds are then the page's.

import { SWAP_LOSS_NOTABLE, judgeSwap } from '#lib/internals/protocol/rules.js';
import { toFloat } from '#lib/utils/decimal.js';
import { formatNumber } from '#lib/utils/format.js';

/**
 * What a swap gives up against the oracle (`judgeSwap`'s loss) as the summary
 * confirmed before the wallet says it: "1.45% worse", "0.30% better"
 */
export function swapInWords(loss: bigint): string {
	return loss < 0n
		? `${formatNumber(toFloat(-loss) * 100)}% better`
		: `${formatNumber(toFloat(loss) * 100)}% worse`;
}

/**
 * The way out of a leveraged position against the oracle: what selling back
 * the collateral an open or a lever up buys would give up now, judged as the
 * swap itself is (`judgeSwap`). Such a loan holds no BOLD, so it is left by
 * that sale, and a pool that sells collateral near the oracle price may pay
 * next to nothing for it. The forms say so from `severe` and hold nothing
 * back for it: the pool may fill again, and the debt can be repaid with BOLD
 * from elsewhere. Null with no quote of the sale (a lever down is the sale),
 * or no price.
 */
export function judgeWayBack(
	quote: { flashLoanAmount: bigint; saleBack: bigint | null } | null,
	price: bigint | null | undefined
) {
	if (quote === null || quote.saleBack === null || price === null || price === undefined) {
		return null;
	}
	const judgement = judgeSwap({
		sells: true,
		collateral: quote.flashLoanAmount,
		bold: quote.saleBack,
		price
	});
	return judgement === null
		? null
		: { collateral: quote.flashLoanAmount, bold: quote.saleBack, ...judgement };
}

/** The BOLD a judged swap moves for each of the collateral, to compare with the market's price */
export function swapRate({ collateral, bold }: { collateral: bigint; bold: bigint }): bigint {
	return (bold * 10n ** 18n) / collateral;
}

/** The quote on screen as a swap (`judgeSwap`'s terms), its price as the form holds it; null with no quote */
type QuotedSwap = () => {
	sells: boolean;
	collateral: bigint;
	bold: bigint;
	price: bigint | null | undefined;
	oracleFailed?: boolean;
} | null;

export class SwapCheck {
	readonly #swap: QuotedSwap;

	// An acceptance is of a loss, and holds for about that much given up: the
	// quote is taken again once a block, and one that has since got worse by
	// as much as is worth calling out (SWAP_LOSS_NOTABLE) asks again
	#acceptedLoss = $state<bigint | null>(null);

	/**
	 * The quote on screen against the oracle, with the amounts it was judged
	 * on; null with no quote, or with no price to judge it by
	 */
	readonly judged = $derived.by(() => {
		const swap = this.#swap();
		if (swap === null || swap.price === null || swap.price === undefined) return null;
		const judgement = judgeSwap({ ...swap, price: swap.price });
		return judgement === null
			? null
			: { sells: swap.sells, collateral: swap.collateral, bold: swap.bold, ...judgement };
	});

	/** Whether the user accepted what the quote on screen gives up */
	readonly accepted = $derived(this.judged !== null && this.#accepts(this.judged.loss));

	/** Whether the quote on screen may be sent: judged, and accepted where it needs to be */
	readonly allowsSubmit = $derived(this.allows(this.judged));

	/** The quote on screen against the oracle in words (`swapInWords`); null when not judged */
	readonly inWords = $derived(this.judged === null ? null : swapInWords(this.judged.loss));

	constructor(swap: QuotedSwap) {
		this.#swap = swap;
	}

	/**
	 * Whether a swap so judged may be sent. One that could not be judged may
	 * not: nothing else stands between it and the pool's price. One whose oracle
	 * has failed will never be judged, and the loan it closes has no other way
	 * out for who holds no BOLD: the user compares it with the market, and says so.
	 */
	allows(judged: { loss: bigint; level: string } | null): boolean {
		if (judged === null) return false;
		const asks = judged.level === 'severe' || judged.level === 'unknown';
		return !asks || this.#accepts(judged.loss);
	}

	#accepts(loss: bigint): boolean {
		return this.#acceptedLoss !== null && loss - this.#acceptedLoss < SWAP_LOSS_NOTABLE;
	}

	/** The user ticked, or unticked, the acceptance of the quote on screen */
	accept(accepted: boolean) {
		this.#acceptedLoss = accepted ? (this.judged?.loss ?? null) : null;
	}

	/** After the flow was confirmed: nothing stays accepted */
	reset() {
		this.#acceptedLoss = null;
	}
}
