// Urgent (shutdown) redemption utilities
//
// On a shutdown branch, BOLD can be redeemed against individual troves at
// face value plus a 2% collateral bonus and no fee, via
// TroveManager.urgentRedemption. These helpers port the reference frontend's
// urgent-redemption-utils to truncating bigint math (18 decimals).

import { readContract } from '@wagmi/core';
import { wagmiConfig, getProtocolContract } from '#lib/web3/index.js';
import type { BranchId } from '#lib/types/index.js';

const ONE = 10n ** 18n;

/** Collateral bonus applied to urgent redemptions: 2%, 18 decimals */
export const URGENT_REDEMPTION_BONUS = 2n * 10n ** 16n;

/** 1 + bonus = 1.02, 18 decimals */
export const URGENT_REDEMPTION_BONUS_MULTIPLIER = ONE + URGENT_REDEMPTION_BONUS;

/** Troves shown per page in the manual selection table */
export const URGENT_REDEMPTION_TROVES_PER_PAGE = 20;

/** Maximum troves fetched per branch (reference-frontend parity) */
export const MAX_REDEEMABLE_TROVES = 200;

export interface RedeemableTrove {
	troveId: bigint;
	debt: bigint;
	coll: bigint;
	interestRate: bigint;
}

export type TroveWithICR = RedeemableTrove & { icr: bigint };

export interface TroveSelectionResult {
	selectedTroves: TroveWithICR[];
	totalDebt: bigint;
	totalColl: bigint;
	actualBoldToRedeem: bigint;
	isAmountCapped: boolean;
}

export interface RedemptionOutput {
	collateral: bigint;
	collateralWithoutBonus: bigint;
	bonus: bigint;
}

/** Individual collateral ratio, 18 decimals (0n when the trove has no debt) */
export function calculateICR(coll: bigint, debt: bigint, price: bigint): bigint {
	if (debt === 0n) return 0n;
	return (coll * price) / debt;
}

export function addICRToTroves(troves: RedeemableTrove[], price: bigint): TroveWithICR[] {
	return troves.map((trove) => ({
		...trove,
		icr: calculateICR(trove.coll, trove.debt, price)
	}));
}

/**
 * The BOLD value a trove can actually absorb in an urgent redemption:
 * capped by its debt, and by its collateral valued net of the 2% bonus.
 */
export function effectiveRedeemable(trove: { coll: bigint; debt: bigint }, price: bigint): bigint {
	const collBold = (trove.coll * price) / URGENT_REDEMPTION_BONUS_MULTIPLIER;
	return trove.debt < collBold ? trove.debt : collBold;
}

/** Sort descending by effective redeemable value; does not mutate the input */
export function sortByRedeemableValue<T extends { coll: bigint; debt: bigint }>(
	troves: T[],
	price: bigint
): T[] {
	return [...troves].sort((a, b) => {
		const diff = effectiveRedeemable(b, price) - effectiveRedeemable(a, price);
		return diff > 0n ? 1 : diff < 0n ? -1 : 0;
	});
}

/** Totals for a set of troves, and the BOLD they can absorb of boldAmount */
function summariseSelection(
	selectedTroves: TroveWithICR[],
	boldAmount: bigint,
	price: bigint
): TroveSelectionResult {
	let totalDebt = 0n;
	let totalColl = 0n;
	let totalRedeemable = 0n;
	for (const trove of selectedTroves) {
		totalDebt += trove.debt;
		totalColl += trove.coll;
		totalRedeemable += effectiveRedeemable(trove, price);
	}

	const isAmountCapped = totalRedeemable < boldAmount;

	return {
		selectedTroves,
		totalDebt,
		totalColl,
		actualBoldToRedeem: isAmountCapped ? totalRedeemable : boldAmount,
		isAmountCapped
	};
}

/**
 * Greedily select the most redeemable troves until the requested amount is
 * covered. When the whole set covers less, the amount is capped to what the
 * selection can absorb (isAmountCapped).
 */
export function selectOptimalTroves(
	troves: TroveWithICR[],
	boldAmount: bigint,
	price: bigint
): TroveSelectionResult {
	const validTroves = troves.filter((trove) => trove.debt > 0n);
	const sortedTroves = sortByRedeemableValue(validTroves, price);

	const selectedTroves: TroveWithICR[] = [];
	let covered = 0n;
	for (const trove of sortedTroves) {
		if (covered >= boldAmount) break;
		selectedTroves.push(trove);
		covered += effectiveRedeemable(trove, price);
	}

	return summariseSelection(selectedTroves, boldAmount, price);
}

/**
 * The troves the user ticked, in list order. The amount is capped, as in
 * selectOptimalTroves, when they can absorb less than requested.
 */
export function selectTrovesById(
	troves: TroveWithICR[],
	troveIds: ReadonlySet<bigint>,
	boldAmount: bigint,
	price: bigint
): TroveSelectionResult {
	return summariseSelection(
		troves.filter((trove) => troveIds.has(trove.troveId)),
		boldAmount,
		price
	);
}

/**
 * Preview the collateral received for redeeming boldAmount against the
 * selected troves: per-trove, capped at the trove's debt and collateral,
 * with the 2% bonus baked into the exchange rate.
 */
export function calculateRedemptionOutput(
	selectedTroves: TroveWithICR[],
	boldAmount: bigint,
	price: bigint
): RedemptionOutput {
	if (price === 0n || selectedTroves.length === 0) {
		return { collateral: 0n, collateralWithoutBonus: 0n, bonus: 0n };
	}

	let totalCollateral = 0n;
	let remainingBold = boldAmount;

	for (const trove of selectedTroves) {
		if (remainingBold <= 0n) break;

		const boldFromTrove = trove.debt < remainingBold ? trove.debt : remainingBold;
		const collFromTrove = (boldFromTrove * URGENT_REDEMPTION_BONUS_MULTIPLIER) / price;

		if (collFromTrove < trove.coll) {
			totalCollateral += collFromTrove;
			remainingBold -= boldFromTrove;
		} else {
			// Collateral-limited trove: take all of it, absorbing only the
			// BOLD its collateral is worth net of the bonus
			totalCollateral += trove.coll;
			remainingBold -= (trove.coll * price) / URGENT_REDEMPTION_BONUS_MULTIPLIER;
		}
	}

	const collateralWithoutBonus = ((boldAmount - remainingBold) * ONE) / price;

	return {
		collateral: totalCollateral,
		collateralWithoutBonus,
		bonus: totalCollateral - collateralWithoutBonus
	};
}

/** The slippage field's range, in percent. At 100% the floor would be 0, which the flow refuses. */
export const URGENT_SLIPPAGE_MIN_PERCENT = 0.1;
export const URGENT_SLIPPAGE_MAX_PERCENT = 5;
/** The slippage field's starting value, in percent */
export const URGENT_SLIPPAGE_DEFAULT_PERCENT = 1;

/**
 * The slippage field's value clamped to its range, in percent (to show) and
 * as an 18-decimal fraction, to 0.01%. An empty or non-numeric field counts
 * as the minimum.
 */
export function clampUrgentSlippage(percent: number | null | undefined): {
	percent: number;
	fraction: bigint;
} {
	const clamped = Math.min(
		Math.max(Number.isFinite(percent) ? (percent as number) : 0, URGENT_SLIPPAGE_MIN_PERCENT),
		URGENT_SLIPPAGE_MAX_PERCENT
	);
	return { percent: clamped, fraction: BigInt(Math.round(clamped * 100)) * 10n ** 14n };
}

/** Slippage floor: expectedColl * (1 - slippagePct) */
export function calculateMinCollateral(expectedColl: bigint, slippagePct: bigint): bigint {
	return (expectedColl * (ONE - slippagePct)) / ONE;
}

/** 0xabcd…1234 display form of a 256-bit trove id */
export function shortenTroveId(id: bigint): string {
	const hex = id.toString(16).padStart(64, '0');
	return `0x${hex.slice(0, 4)}…${hex.slice(-4)}`;
}

/**
 * Fetch the redeemable troves of a branch via MultiTroveGetter, most
 * troves-per-call capped at the reference frontend's 200.
 */
export async function fetchRedeemableTroves(
	branchId: BranchId,
	maxTroves = MAX_REDEEMABLE_TROVES
): Promise<RedeemableTrove[]> {
	const multiTroveGetter = getProtocolContract('MultiTroveGetter');

	const troves = await readContract(wagmiConfig, {
		...multiTroveGetter,
		functionName: 'getMultipleSortedTroves',
		args: [BigInt(branchId), -1n, BigInt(maxTroves)]
	});

	return troves
		.filter((t) => t.entireDebt > 0n)
		.map((t) => ({
			troveId: t.id,
			debt: t.entireDebt,
			coll: t.entireColl,
			interestRate: t.annualInterestRate
		}));
}
