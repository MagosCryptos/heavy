// How exposed a loan is to redemptions, which take the lowest-rate loans first:
// the loan pages and the rate field each worked it out from the debt ahead of
// a rate.

import { getRedemptionRisk } from '#lib/internals/protocol/rules.js';
import { toFloat } from '#lib/utils/decimal.js';

/**
 * The risk of a rate with `debtInFront` of the branch's `branchTotalDebt`
 * ahead of it; null while the figures are unknown or the branch has no debt.
 */
export function redemptionRisk(
	inputs: { debtInFront: bigint; branchTotalDebt: bigint } | null
): 'low' | 'medium' | 'high' | null {
	if (inputs === null || inputs.branchTotalDebt === 0n) return null;
	return getRedemptionRisk(toFloat(inputs.debtInFront), toFloat(inputs.branchTotalDebt));
}
