// The swap quotes behind the leverage forms and the close page, so a page
// asks for the quote it needs and not for the reader that takes it.

import {
	calculateLeverageParams,
	quoteExactOutput,
	quoteLeverageChange,
	quoteSaleBack
} from '#lib/internals/leverage/quotes.js';
import { assertFlashLoanable } from '#lib/internals/leverage/flashLoans.js';
import { applySlippage } from '#lib/internals/protocol/rules.js';
import type { TxReviewItem } from '#lib/state/transactions/index.js';
import type { BranchId } from '#lib/types/index.js';
import { formatNumber } from '#lib/utils/format.js';
import { isWethBranch } from '../deployment/deployment.js';
import { MatchedQuote } from './matchedQuote.svelte.js';

/** A quote's price impact as a review row says it: a dash where it can't be told, never 0% */
export function priceImpactInWords(priceImpact: number | null): string {
	return priceImpact === null ? '—' : `${formatNumber(priceImpact * 100)}%`;
}

/**
 * What an open or a lever up buys over the flash loan, as a review row says it.
 * The swap spends all the BOLD borrowed, 0.05% more than quoted, and the zapper
 * hands back what it buys beyond the collateral owed, as it bought it: on the
 * ETH branch that is WETH, a balance no page shows.
 */
export function swapLeftover(branchId: BranchId, symbol: string): TxReviewItem {
	return {
		label: 'Left over from the swap',
		value: `Returned to your wallet as ${isWethBranch(branchId) ? 'WETH' : symbol}`
	};
}

/**
 * The quote for opening a leveraged position, taken as the form changes, with
 * what selling the collateral it buys would return now (`saleBack`: the way
 * out, quoted beside the way in). Create during component initialisation.
 */
export function openLeverageQuote<
	Inputs extends { deposit: bigint; leverage: number; branchId: BranchId }
>(inputs: () => Inputs, wanted: () => boolean) {
	return new MatchedQuote<
		Inputs,
		Awaited<ReturnType<typeof calculateLeverageParams>> & { saleBack: bigint }
	>({
		inputs,
		wanted,
		take: async ({ deposit, leverage, branchId }) => {
			const quote = await calculateLeverageParams(deposit, leverage, branchId);
			return { ...quote, saleBack: await quoteSaleBack(quote.flashLoanAmount, branchId) };
		}
	});
}

/**
 * The quote for levering a loan up or down, taken as the slider moves. It is
 * matched on what the user chose (the inputs), and the flash loan is sized as
 * it is taken (`flashLoan`) and carried with it: the size follows the debt,
 * which interest moves at every block, so as an input it would drop the quote
 * at every read of the loan. A lever up carries what selling the collateral it
 * buys would return now (`saleBack`); a lever down is that sale, and carries
 * null. Create during component initialisation.
 */
export function leverageChangeQuote<
	Inputs extends { direction: Parameters<typeof quoteLeverageChange>[0]; branchId: BranchId }
>(inputs: () => Inputs, flashLoan: () => bigint, wanted: () => boolean) {
	return new MatchedQuote<
		Inputs,
		Awaited<ReturnType<typeof quoteLeverageChange>> & {
			flashLoanAmount: bigint;
			saleBack: bigint | null;
		}
	>({
		inputs,
		wanted,
		take: async ({ direction, branchId }) => {
			const flashLoanAmount = flashLoan();
			const quote = await quoteLeverageChange(direction, flashLoanAmount, branchId);
			return {
				flashLoanAmount,
				...quote,
				saleBack: direction === 'up' ? await quoteSaleBack(flashLoanAmount, branchId) : null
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
