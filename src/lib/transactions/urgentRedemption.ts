// Urgent (shutdown) redemption utilities
//
// On a shutdown branch, BOLD can be redeemed against individual troves at
// face value plus a 2% collateral bonus and no fee, via
// TroveManager.urgentRedemption. These helpers port the reference frontend's
// urgent-redemption-utils to truncating bigint math (18 decimals).

import { readContract, readContracts } from '@wagmi/core';
import { wagmiConfig, getBranchContract, getProtocolContract } from '#lib/web3/index.js';
import type { BranchId } from '#lib/types/index.js';

const ONE = 10n ** 18n;

/** Collateral bonus applied to urgent redemptions: 2%, 18 decimals */
export const URGENT_REDEMPTION_BONUS = 2n * 10n ** 16n;

/** 1 + bonus = 1.02, 18 decimals */
export const URGENT_REDEMPTION_BONUS_MULTIPLIER = ONE + URGENT_REDEMPTION_BONUS;

/** Troves shown per page in the manual selection table */
export const URGENT_REDEMPTION_TROVES_PER_PAGE = 20;

/**
 * Troves MultiTroveGetter is asked for in one call: it reads each on chain, so
 * a call is bounded by gas. 200 is what the reference frontend asks for in
 * all; here it is the size of a page.
 */
export const REDEEMABLE_TROVES_PAGE_SIZE = 200;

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
 * Every trove of a branch an urgent redemption can take BOLD from.
 *
 * MultiTroveGetter lists the troves in SortedTroves, and a page of it is
 * bounded, so the whole list is read a page at a time. A zombie trove (one a
 * redemption left under the minimum debt) is not in SortedTroves, though
 * `urgentRedemption` accepts it as long as it still owes something, so the
 * troves TroveManager holds that the list lacks are read as well. Those are
 * zombies, or a trove opened between the two reads: either is redeemable.
 * On mainnet on 2026-10-19, 45 troves were zombies, all with no debt left,
 * which `urgentRedemption` skips and this leaves out.
 */
export async function fetchRedeemableTroves(
	branchId: BranchId,
	pageSize = REDEEMABLE_TROVES_PAGE_SIZE
): Promise<RedeemableTrove[]> {
	const troveManager = getBranchContract(branchId, 'TroveManager');
	const multiTroveGetter = getProtocolContract('MultiTroveGetter');

	// Every trove the branch has is in this count, listed or not, so it bounds
	// the paging, and says whether any trove is missing from the list
	const total = Number(
		await readContract(wagmiConfig, { ...troveManager, functionName: 'getTroveIdsCount' })
	);

	// From the tail, the lowest interest rate first. A negative start index
	// counts from the tail: -1 is the tail itself, -(n + 1) the n-th trove from it
	const listed = [];
	for (let offset = 0; offset < total; offset += pageSize) {
		const page = await readContract(wagmiConfig, {
			...multiTroveGetter,
			functionName: 'getMultipleSortedTroves',
			args: [BigInt(branchId), -BigInt(offset) - 1n, BigInt(pageSize)]
		});
		listed.push(...page);
		if (page.length < pageSize) break;
	}

	const troves = listed.map((t) => ({
		troveId: t.id,
		debt: t.entireDebt,
		coll: t.entireColl,
		interestRate: t.annualInterestRate
	}));
	if (listed.length < total) {
		troves.push(...(await readUnlistedTroves(branchId, total, new Set(listed.map((t) => t.id)))));
	}

	return troves.filter((t) => t.debt > 0n);
}

/** The troves among the branch's `total` that `listed` (SortedTroves' ids) lacks */
async function readUnlistedTroves(
	branchId: BranchId,
	total: number,
	listed: ReadonlySet<bigint>
): Promise<RedeemableTrove[]> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const ids = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: Array.from({ length: total }, (_, index) => ({
			...troveManager,
			functionName: 'getTroveFromTroveIdsArray' as const,
			args: [BigInt(index)] as const
		}))
	});
	const unlisted = ids.filter((id) => !listed.has(id));
	if (unlisted.length === 0) return [];

	const data = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: unlisted.map((id) => ({
			...troveManager,
			functionName: 'getLatestTroveData' as const,
			args: [id] as const
		}))
	});
	return unlisted.map((troveId, index) => ({
		troveId,
		debt: data[index]!.entireDebt,
		coll: data[index]!.entireColl,
		interestRate: data[index]!.annualInterestRate
	}));
}
