// The leverage the multiply form and the loan's leverage tab offer: how far a
// branch lets a loan be levered, what a leverage means as a liquidation price
// and back, and how a loan stands now. Plain functions over the protocol's
// leverage maths and the branch's MCR.

import type { BranchId } from '#lib/types/index.js';
import {
	LEVERAGE_FACTOR_MIN,
	calculateLeverageFromPosition,
	getBranchMCR,
	getLeverageFactorFromLiquidationPrice,
	getLiquidationPriceFromLeverage,
	getLoanDetails,
	getMaxLeverageFactor,
	roundLeverageFactor
} from '#lib/internals/protocol/rules.js';

/** The leverage a branch offers for a new loan: the least, and the most its MCR allows */
export function leverageLimits(branchId: BranchId): { min: number; max: number } {
	return { min: LEVERAGE_FACTOR_MIN, max: getMaxLeverageFactor(getBranchMCR(branchId)) };
}

/** The slider's value for `value`: capped at the most the branch allows, in the slider's 0.1 steps */
export function snapLeverage(value: number, max: number): number {
	return roundLeverageFactor(Math.min(value, max));
}

/** The liquidation price at a leverage on the branch; null at 1x or below, or without a price */
export function liquidationPriceAtLeverage(
	leverage: number,
	price: number,
	branchId: BranchId
): number | null {
	return getLiquidationPriceFromLeverage(leverage, price, getBranchMCR(branchId));
}

/**
 * The leverage whose liquidation price is `liquidationPrice`, kept within
 * `range` and the slider's steps. A price no leverage reaches asks for the most
 * there is.
 */
export function leverageAtLiquidationPrice(
	liquidationPrice: number,
	price: number,
	branchId: BranchId,
	range: { min: number; max: number }
): number {
	const leverage =
		getLeverageFactorFromLiquidationPrice(liquidationPrice, price, getBranchMCR(branchId)) ??
		range.max;
	return roundLeverageFactor(Math.min(Math.max(leverage, range.min), range.max));
}

/** How levered a loan is now (infinite when its debt is at or over its collateral's value) */
export function leverageOf(collateral: number, debt: number, price: number): number {
	return calculateLeverageFromPosition(collateral, debt, price);
}

/**
 * A loan as the multiply view shows it: the leverage it stands at (null when
 * unknown or infinite) and its equity in collateral terms, upstream's "Net value"
 */
export function leveragedPosition(position: {
	branchId: BranchId;
	collateral: number;
	debt: number;
	price: number | null;
}): { leverage: number | null; netValue: number | null } {
	const { leverageFactor, depositPreLeverage } = getLoanDetails({
		deposit: position.collateral,
		debt: position.debt,
		minCollRatio: getBranchMCR(position.branchId),
		collPrice: position.price
	});
	return {
		leverage: leverageFactor !== null && Number.isFinite(leverageFactor) ? leverageFactor : null,
		netValue: depositPreLeverage
	};
}
