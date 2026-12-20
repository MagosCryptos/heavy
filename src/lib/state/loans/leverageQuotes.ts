// The swap quotes behind the leverage forms and the close page, so a page
// asks for the quote it needs and not for the reader that takes it.

import {
	calculateLeverageParams,
	quoteExactOutput,
	quoteLeverageChange
} from '#lib/internals/leverage/quotes.js';
import { assertFlashLoanable } from '#lib/internals/leverage/flashLoans.js';
import { applySlippage } from '#lib/internals/protocol/rules.js';
import type { BranchId } from '#lib/types/index.js';
import { formatNumber } from '#lib/utils/format.js';
import { MatchedQuote } from './matchedQuote.svelte.js';

/** A quote's price impact as a review row says it: a dash where it can't be told, never 0% */
export function priceImpactInWords(priceImpact: number | null): string {
	return priceImpact === null ? '—' : `${formatNumber(priceImpact * 100)}%`;
}

/**
 * The quote for opening a leveraged position, taken as the form changes. Create
 * during component initialisation.
 */
export function openLeverageQuote<
	Inputs extends { deposit: bigint; leverage: number; branchId: BranchId }
>(inputs: () => Inputs, wanted: () => boolean) {
	return new MatchedQuote<Inputs, Awaited<ReturnType<typeof calculateLeverageParams>>>({
		inputs,
		wanted,
		take: ({ deposit, leverage, branchId }) => calculateLeverageParams(deposit, leverage, branchId)
	});
}

/**
 * The quote for levering a loan up or down, taken as the slider moves. It is
 * matched on what the user chose (the inputs), and the flash loan is sized as
 * it is taken (`flashLoan`) and carried with it: the size follows the debt,
 * which interest moves at every block, so as an input it would drop the quote
 * at every read of the loan. Create during component initialisation.
 */
export function leverageChangeQuote<
	Inputs extends { direction: Parameters<typeof quoteLeverageChange>[0]; branchId: BranchId }
>(inputs: () => Inputs, flashLoan: () => bigint, wanted: () => boolean) {
	return new MatchedQuote<
		Inputs,
		Awaited<ReturnType<typeof quoteLeverageChange>> & { flashLoanAmount: bigint }
	>({
		inputs,
		wanted,
		take: async ({ direction, branchId }) => {
			const flashLoanAmount = flashLoan();
			return {
				flashLoanAmount,
				...(await quoteLeverageChange(direction, flashLoanAmount, branchId))
			};
		}
	});
}

// Extra BOLD requested from the collateral swap above the exact debt so a
// small price move between quote and execution still covers the debt.
// Matches the reference frontend's LEVERAGE_SLIPPAGE_TOLERANCE (0.05%);
// any surplus BOLD is refunded to the user by the zapper.
const CLOSE_SLIPPAGE_TOLERANCE = 0.0005;

/**
 * What closing from the loan's collateral would take: the collateral to
 * flash-loan (the exchange's quote for the debt plus slippage), the BOLD that
 * sale buys, and the collateral left for the user. 'unviable' means the
 * exchange asks more collateral for the debt than the trove holds, so it
 * can't be closed this way (the pool's price says that, not the oracle's: a
 * thin pool asks it of a healthy loan); a FlashLoanTooLargeError, that
 * Balancer can't lend that much of it; an InsufficientLiquidityError, that the
 * exchange can't fill the swap at all.
 */
export async function quoteCloseFromCollateral(
	debt: bigint,
	coll: bigint,
	branchId: BranchId
): Promise<'unviable' | { flashLoanAmount: bigint; boldAmount: bigint; minCollateral: bigint }> {
	const boldAmount = applySlippage(debt, CLOSE_SLIPPAGE_TOLERANCE, true);
	const flashLoanAmount = await quoteExactOutput(boldAmount, true, branchId);
	if (flashLoanAmount >= coll) return 'unviable';
	await assertFlashLoanable(branchId, flashLoanAmount);
	return { flashLoanAmount, boldAmount, minCollateral: coll - flashLoanAmount };
}
