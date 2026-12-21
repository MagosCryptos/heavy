// The protocol's rules and maths as pure functions: what a page may call while
// it renders, and what a reader, a state object or a flow decides with. They read
// nothing and keep nothing (tests/unit/architecture/protocol.test.ts).

import { isAddressEqual, zeroAddress } from 'viem';
import { LEGACY, type LegacyBranchId } from '../../../config/legacy.js';
import type {
	Address,
	BranchId,
	GovernancePeriod,
	GovernanceUserState,
	InitiativeAllocation,
	InitiativeStatus,
	UserAllocation,
	Vote,
	LoanStatus,
	TroveStatus
} from '#lib/types/index.js';
import { toFloat } from '#lib/utils/decimal.js';
import { formatNumber, formatAmount } from '#lib/utils/format.js';

// ===== leverage =====

// Leverage/Multiply math utilities

// Constants
export const LEVERAGE_FACTOR_MIN = 1.1;
const LEVERAGE_FACTOR_PRECISION = 0.1;
export const MAX_LTV_ALLOWED_RATIO = 0.916666667; // ~91.67% of max LTV allowed when opening
// 0.05% — matches the reference frontend's LEVERAGE_SLIPPAGE_TOLERANCE and the
// close flow's CLOSE_SLIPPAGE_TOLERANCE. On open/lever-up the zapper spends the
// full quoted BOLD as exact-input debt, so a looser tolerance draws that much
// extra debt (understating liquidation risk); on lever-down it is the min-out
// floor (MEV/sandwich protection).
export const SLIPPAGE_TOLERANCE = 0.0005;

// Risk thresholds (as ratio of maxLTV)
const LTV_RISK = {
	medium: 0.54,
	high: 0.73
} as const;

type RiskLevel = 'low' | 'medium' | 'high' | 'liquidatable';

/**
 * Get leverage factor from LTV
 * Formula: leverage = 1 / (1 - LTV)
 */
export function getLeverageFactorFromLtv(ltv: number): number {
	if (ltv >= 1) return Infinity;
	return 1 / (1 - ltv);
}

/**
 * Round leverage factor to precision
 */
export function roundLeverageFactor(leverageFactor: number): number {
	return Math.round(leverageFactor / LEVERAGE_FACTOR_PRECISION) * LEVERAGE_FACTOR_PRECISION;
}

/**
 * Get liquidation price from deposit and borrowed amounts
 */
export function getLiquidationPrice(
	deposit: number,
	borrowed: number,
	minCollRatio: number
): number | null {
	if (deposit <= 0 || borrowed <= 0) return null;
	if (minCollRatio <= 1) return null;
	return (borrowed * minCollRatio) / deposit;
}

/**
 * The leverage at which a position liquidates at `liquidationPrice`, for a
 * collateral price and MCR. The liquidation price is debt × MCR / coll, and
 * at leverage L the debt is coll × price × (1 − 1/L), so
 * L = price × MCR / (price × MCR − liquidationPrice). Null when no leverage
 * gets there: at or above price × MCR the position is liquidatable already.
 * (Upstream liquity-math.ts getLeverageFactorFromLiquidationPrice.)
 */
export function getLeverageFactorFromLiquidationPrice(
	liquidationPrice: number,
	collPrice: number,
	minCollRatio: number
): number | null {
	const threshold = collPrice * minCollRatio;
	if (!(threshold > 0) || liquidationPrice >= threshold) return null;
	return threshold / (threshold - liquidationPrice);
}

/** The liquidation price at leverage L: price × MCR × (1 − 1/L) */
export function getLiquidationPriceFromLeverage(
	leverage: number,
	collPrice: number,
	minCollRatio: number
): number | null {
	if (!(leverage > 1) || !(collPrice > 0)) return null;
	return collPrice * minCollRatio * (1 - 1 / leverage);
}

/**
 * Get LTV (Loan-to-Value ratio)
 */
export function getLtv(deposit: number, debt: number, collPrice: number): number | null {
	const depositUsd = deposit * collPrice;
	return depositUsd > 0 ? debt / depositUsd : null;
}

/**
 * Get liquidation risk level based on current LTV vs max LTV
 */
export function getLiquidationRisk(ltv: number, maxLtv: number): RiskLevel {
	if (ltv <= 0) return 'low';
	if (ltv > maxLtv) return 'liquidatable';
	if (ltv > maxLtv * LTV_RISK.high) return 'high';
	if (ltv > maxLtv * LTV_RISK.medium) return 'medium';
	return 'low';
}

/**
 * Get max leverage factor allowed for a given collateral ratio
 */
export function getMaxLeverageFactor(minCollRatio: number): number {
	// maxLTV = 1 / minCollRatio
	// maxLeverage = 1 / (1 - maxLTV) = minCollRatio / (minCollRatio - 1)
	const maxLtv = 1 / minCollRatio;
	const maxLtvAllowed = maxLtv * MAX_LTV_ALLOWED_RATIO;
	return getLeverageFactorFromLtv(maxLtvAllowed);
}

/**
 * Calculate leverage factor from deposit and debt
 */
export function calculateLeverageFromPosition(
	deposit: number,
	debt: number,
	collPrice: number
): number {
	const depositValue = deposit * collPrice;
	if (depositValue <= debt) return Infinity;
	// netDeposit = depositValue - debt
	// leverage = depositValue / netDeposit
	return depositValue / (depositValue - debt);
}

/**
 * Bigint versions for contract interactions
 */
export const DECIMAL_PRECISION = 10n ** 18n;

/**
 * Apply slippage to an amount (increase for output, decrease for input)
 */
export function applySlippage(amount: bigint, slippage: number, increase: boolean): bigint {
	const factor = increase ? 1 + slippage : 1 - slippage;
	return (amount * BigInt(Math.round(factor * 1e18))) / DECIMAL_PRECISION;
}

// ===== swaps =====

// A leverage swap fills at the exchange's price, not the oracle's, and outside
// Safety Mode no contract holds it to the oracle: the zapper sells or buys at
// whatever the pool quotes. So a form judges each quote against the oracle
// value of the collateral it moves before anything is sent.

/**
 * From this much given up against the oracle a leverage swap is called out:
 * 1%, where the reference frontend turns a price impact red
 * (LEVERAGE_PRICE_IMPACT_HIGH)
 */
export const SWAP_LOSS_NOTABLE = DECIMAL_PRECISION / 100n;

/**
 * From this much the user has to accept it: 5%, what a liquidation takes of
 * a loan's debt (LIQUIDATION_PENALTY_SP)
 */
export const SWAP_LOSS_SEVERE = (5n * DECIMAL_PRECISION) / 100n;

/**
 * A leverage swap against the oracle: what the collateral it moves is worth at
 * the oracle price (in BOLD, counted at $1 as the protocol counts it), and the
 * share of that worth the swap gives up (1e18 is all of it): how far the BOLD
 * a sale returns falls short of it, or how far the BOLD a purchase pays goes
 * over it. Negative when the swap does better than the oracle. The pool's
 * price, its fees and what BOLD trades at all count. Null without a price or
 * an amount: there is nothing to judge against. Once the oracle has failed the
 * price is the protocol's fallback, which the market may have left either way:
 * the level is then unknown, whatever the loss against it.
 */
export function judgeSwap(swap: {
	/** Collateral sold for BOLD (a lever down, a close), or bought with it (an open, a lever up) */
	sells: boolean;
	collateral: bigint;
	/** The least BOLD the sale returns, or the most the purchase pays */
	bold: bigint;
	/** The oracle's price, 1e18-scaled */
	price: bigint;
	/** The oracle has failed: only a close can meet it, on the shut-down branch it leaves */
	oracleFailed?: boolean;
}): {
	oracleValue: bigint;
	loss: bigint;
	level: 'fair' | 'notable' | 'severe' | 'unknown';
} | null {
	const oracleValue = (swap.collateral * swap.price) / DECIMAL_PRECISION;
	if (oracleValue <= 0n) return null;
	const givenUp = swap.sells ? oracleValue - swap.bold : swap.bold - oracleValue;
	const loss = (givenUp * DECIMAL_PRECISION) / oracleValue;
	return {
		oracleValue,
		loss,
		level: swap.oracleFailed
			? 'unknown'
			: loss >= SWAP_LOSS_SEVERE
				? 'severe'
				: loss >= SWAP_LOSS_NOTABLE
					? 'notable'
					: 'fair'
	};
}

/**
 * Whether selling `sold` of a loan's collateral to repay `repaid` BOLD lowers
 * its LTV. It does only while the sale returns more BOLD per unit of
 * collateral than the loan owes per unit, whatever the price: sold for less,
 * the collateral leaves faster than the debt and the LTV rises.
 */
export function saleLowersLtv(
	loan: { deposit: bigint; debt: bigint },
	sold: bigint,
	repaid: bigint
): boolean {
	return repaid * loan.deposit > loan.debt * sold;
}

// ===== ccr =====

// The branch-level collateral rules: what BorrowerOperations refuses when a
// branch's total collateral ratio (TCR) is below its critical ratio (CCR),
// or would end up there. Every figure is a 1e18-scaled bigint, as on chain,
// so a change that lands exactly on CCR is judged the way the contract
// judges it. The simulation before a send catches all of these anyway; this
// lets a form say why before anything is signed (and before an LST approval
// is mined for a step that would revert).

/** LiquityMath._computeCR's ratio for zero debt */
const MAX_CR = 2n ** 256n - 1n;

/** A branch's totals, as the safety-mode state object last read them */
export interface BranchTotals {
	/** TroveManager.getEntireBranchColl */
	totalColl: bigint;
	/** TroveManager.getEntireBranchDebt, pending interest included */
	totalDebt: bigint;
	/** PriceFeed.fetchPrice, the price BorrowerOperations checks against */
	price: bigint;
	ccr: bigint;
}

/** One trove's change, as BorrowerOperations' TroveChange counts it */
export interface TroveChange {
	collIncrease?: bigint;
	collDecrease?: bigint;
	debtIncrease?: bigint;
	debtDecrease?: bigint;
	/** Charged on opening, borrowing more, a rate change inside the cooldown and a batch join */
	upfrontFee?: bigint;
}

/** LiquityMath._computeCR: coll × price / debt, the maximum for no debt */
export function computeCr(coll: bigint, debt: bigint, price: bigint): bigint {
	return debt > 0n ? (coll * price) / debt : MAX_CR;
}

export function getTcr(totals: BranchTotals): bigint {
	return computeCr(totals.totalColl, totals.totalDebt, totals.price);
}

export function isBelowCcr(totals: BranchTotals): boolean {
	return getTcr(totals) < totals.ccr;
}

/**
 * The shutdown ratio of each branch (Constants.sol SCR_WETH and SCR_SETH;
 * `BorrowerOperations.SCR()` said the same on mainnet, 2026-12-20). Immutable
 * on-chain, like MCR.
 */
const BRANCH_SCR: Record<BranchId, bigint> = {
	0: 1_100_000_000_000_000_000n, // ETH: 110%
	1: 1_200_000_000_000_000_000n, // WSTETH: 120%
	2: 1_200_000_000_000_000_000n // RETH: 120%
};

/**
 * Whether redemptions are routed to a branch: one that is not shut down and
 * whose TCR is at or over its shutdown ratio
 * (TroveManager.getUnbackedPortionPriceAndRedeemability)
 */
export function takesRedemptions(
	branchId: BranchId,
	totals: BranchTotals,
	isShutdown: boolean
): boolean {
	return !isShutdown && getTcr(totals) >= BRANCH_SCR[branchId];
}

/**
 * The branches a redemption takes nothing from. CollateralRegistry
 * .redeemCollateral splits one over the branches redemptions are routed to
 * (`routed`: which the caller knows to be), by the debt each has over its
 * stability pool's deposits. A branch whose pool covers its debt has none and
 * takes nothing, unless none of them has any: then the split is by debt, and
 * no branch is shielded. A branch redemptions are not routed to is not
 * shielded either: nobody borrows on one.
 */
export function redemptionShielded<T extends { totalDeposits: bigint; branchDebt: bigint }>(
	pools: readonly T[],
	routed: (pool: T) => boolean
): T[] {
	const takers = pools.filter(routed);
	const covered = takers.filter((pool) => pool.totalDeposits >= pool.branchDebt);
	return covered.length === takers.length ? [] : covered;
}

/** The TCR after a change: BorrowerOperations._getNewTCRFromTroveChange */
export function projectTcr(totals: BranchTotals, change: TroveChange): bigint {
	const coll = totals.totalColl + (change.collIncrease ?? 0n) - (change.collDecrease ?? 0n);
	const debt =
		totals.totalDebt +
		(change.debtIncrease ?? 0n) +
		(change.upfrontFee ?? 0n) -
		(change.debtDecrease ?? 0n);
	return computeCr(coll > 0n ? coll : 0n, debt > 0n ? debt : 0n, totals.price);
}

/** A ratio as a percentage, rounded down to 0.1 so a TCR under CCR never prints as CCR */
function percent(ratio: bigint): string {
	const tenths = (ratio * 1000n) / DECIMAL_PRECISION;
	const whole = tenths / 10n;
	const fraction = tenths % 10n;
	return fraction === 0n ? `${whole}%` : `${whole}.${fraction}%`;
}

function safetyMode(totals: BranchTotals): string {
	return `This branch is in Safety Mode: its collateral ratio is ${percent(getTcr(totals))}, under its critical ratio of ${percent(totals.ccr)}.`;
}

/**
 * Why BorrowerOperations would refuse this operation for the branch's
 * collateral ratio, or null when it wouldn't. Unknown totals never block:
 * the simulation is the backstop. A shut-down branch skips the close check,
 * as the contract does (opening and adjusting are refused there anyway).
 * `swap` words a withdrawal as a lever down: the collateral decrease is sold
 * and the debt decrease is what the sale returns.
 *
 * The operation is one of:
 * - `open`: opening a loan, plain, in a batch or through a zapper
 * - `adjust`: changing collateral or debt, a zombie adjust, a lever up or down
 * - `close`: closing, plain or from collateral
 * - `fee`: a change whose only effect on the totals is an upfront fee (a rate
 *   change inside the cooldown, joining or switching a batch)
 */
export function ccrRestriction(
	operation: 'open' | 'adjust' | 'close' | 'fee',
	totals: BranchTotals | null | undefined,
	change: TroveChange,
	options: { shutDown?: boolean; swap?: boolean } = {}
): {
	code: 'open' | 'borrow' | 'withdraw' | 'pushBelow' | 'close' | 'fee';
	message: string;
} | null {
	if (!totals) return null;
	const below = isBelowCcr(totals);
	const newTcr = projectTcr(totals, change);
	const ccr = percent(totals.ccr);
	const after = percent(newTcr);

	switch (operation) {
		case 'open':
			// BorrowerOperations.sol:360-361, in both modes
			if (newTcr >= totals.ccr) return null;
			return {
				code: 'open',
				message: below
					? `${safetyMode(totals)} A new loan has to bring it back to ${ccr}, and this one would leave it at ${after}.`
					: `This loan would bring the branch's collateral ratio to ${after}, under its critical ratio of ${ccr}, which the protocol doesn't allow. Borrow less or deposit more.`
			};

		case 'adjust': {
			// _requireValidAdjustmentInCurrentMode, :1409
			if (!below) {
				if (newTcr >= totals.ccr) return null;
				return {
					code: 'pushBelow',
					message: `This change would bring the branch's collateral ratio to ${after}, under its critical ratio of ${ccr}, which the protocol doesn't allow.`
				};
			}
			if ((change.debtIncrease ?? 0n) > 0n && newTcr < totals.ccr) {
				return {
					code: 'borrow',
					message: `${safetyMode(totals)} Borrowing more is allowed only when it brings the branch back to ${ccr}, and this change would leave it at ${after}.`
				};
			}
			const collValue = (change.collDecrease ?? 0n) * totals.price;
			if ((change.debtDecrease ?? 0n) * DECIMAL_PRECISION < collValue) {
				// Rounded up to the cent, so repaying the figure shown is enough
				const cents = (collValue + 10n ** 34n - 1n) / 10n ** 34n;
				const value = formatNumber(Number(cents) / 100);
				return {
					code: 'withdraw',
					message: options.swap
						? `${safetyMode(totals)} Selling collateral to repay is allowed only when the sale returns at least the collateral's oracle value, ${value} BOLD here, and this swap is quoted at ${formatNumber(toFloat(change.debtDecrease ?? 0n))} BOLD after slippage.`
						: `${safetyMode(totals)} Withdrawing collateral needs a repayment worth at least as much at the oracle price: repay at least ${value} BOLD with this withdrawal.`
				};
			}
			return null;
		}

		case 'close':
			// :721-722
			if (options.shutDown || newTcr >= totals.ccr) return null;
			return {
				code: 'close',
				message: below
					? `${safetyMode(totals)} A loan can be closed only if the branch stays at ${ccr} or more, and closing this one would leave it at ${after}. You can still repay part of the debt or add collateral.`
					: `Closing this loan would bring the branch's collateral ratio to ${after}, under its critical ratio of ${ccr}, which the protocol doesn't allow.`
			};

		case 'fee':
			// _applyUpfrontFee, :1186-1189
			if (newTcr >= totals.ccr) return null;
			return {
				code: 'fee',
				message: below
					? `${safetyMode(totals)} A change that charges an upfront fee isn't allowed until the branch is back at ${ccr}.`
					: `This change's upfront fee would bring the branch's collateral ratio to ${after}, under its critical ratio of ${ccr}, which the protocol doesn't allow.`
			};
	}
}

// ===== risk =====

// Risk assessment utilities for loan positions
// Based on Liquity V2 protocol risk calculations

/**
 * Redemption risk thresholds based on debt positioning
 * - low: More than 60% of total debt is in front (safer from redemption)
 * - medium: Between 5% and 60% of debt in front
 * - high: Less than 5% of debt in front (high redemption risk)
 */
export const REDEMPTION_RISK = {
	medium: 0.05, // 5% of total debt in front
	low: 0.6 // 60% of total debt in front
} as const;

/**
 * Branch MCR (Minimum Collateral Ratio) values
 * Individual troves must maintain CR above MCR to avoid liquidation
 */
export const BRANCH_MCR: Record<number, number> = {
	0: 1.1, // ETH: 110%
	1: 1.2, // WSTETH: 120%
	2: 1.2 // RETH: 120%
};

/**
 * Branch BCR (Batch Collateral Ratio) values
 * A trove in a batch must keep MCR + BCR after every operation: opening into
 * a batch, joining or switching one, and any adjustment while in one
 * (BorrowerOperations.sol:357,1180,1429). It is still liquidated at MCR.
 * Immutable on-chain, like MCR.
 */
export const BRANCH_BCR: Record<number, number> = {
	0: 0.1, // ETH: 10%
	1: 0.1, // WSTETH: 10%
	2: 0.1 // RETH: 10%
};

/**
 * Get comprehensive loan details for risk assessment
 */
export function getLoanDetails({
	deposit,
	debt,
	minCollRatio,
	collPrice
}: {
	deposit: number | null;
	debt: number | null;
	/** The branch's MCR as a ratio: 1.1 for 110% */
	minCollRatio: number;
	collPrice: number | null;
}): {
	// Position values
	deposit: number | null;
	debt: number | null;
	collPrice: number | null;
	depositUsd: number | null;

	// LTV metrics
	ltv: number | null;
	maxLtv: number;
	maxLtvAllowed: number;

	// Debt limits
	maxDebt: number | null;
	maxDebtAllowed: number | null;

	// Risk indicators
	status: LoanStatus;
	liquidationRisk: RiskLevel | null;
	liquidationPrice: number | null;

	// Leverage
	leverageFactor: number | null;
	depositPreLeverage: number | null;
} {
	// Calculate max LTV from min collateral ratio
	const maxLtv = 1 / minCollRatio;
	const maxLtvAllowed = maxLtv * MAX_LTV_ALLOWED_RATIO;

	// Calculate deposit value in USD
	const depositUsd = deposit !== null && collPrice !== null ? deposit * collPrice : null;

	// Debt against no collateral can only be liquidated
	const noCollateral = deposit === 0 && debt !== null && debt > 0;

	// Calculate LTV
	let ltv: number | null = null;
	if (debt !== null && depositUsd !== null && depositUsd > 0) {
		ltv = debt / depositUsd;
	} else if (deposit !== null && deposit < 0) {
		ltv = 1; // Underwater if negative deposit
	}

	// Determine loan status
	let status: LoanStatus = null;
	if (noCollateral) {
		status = 'liquidatable';
	} else if (ltv === null) {
		status = null;
	} else if ((deposit !== null && deposit < 0) || ltv > 1) {
		status = 'underwater';
	} else if (ltv > maxLtv) {
		status = 'liquidatable';
	} else if (ltv > maxLtvAllowed) {
		status = 'at-risk';
	} else {
		status = 'healthy';
	}

	// Calculate max debt values
	const maxDebt = depositUsd !== null ? depositUsd * maxLtv : null;
	const maxDebtAllowed = depositUsd !== null && depositUsd > 0 ? depositUsd * maxLtvAllowed : null;

	// Calculate liquidation risk
	const liquidationRisk = noCollateral
		? 'liquidatable'
		: ltv !== null
			? getLiquidationRisk(ltv, maxLtv)
			: null;

	// Calculate leverage factor
	const leverageFactor = ltv !== null ? getLeverageFactorFromLtv(ltv) : null;

	// Calculate pre-leverage deposit
	const depositPreLeverage =
		deposit !== null && leverageFactor !== null && Number.isFinite(leverageFactor)
			? deposit / leverageFactor
			: null;

	// Calculate liquidation price
	const liquidationPrice =
		deposit !== null && debt !== null && deposit > 0
			? getLiquidationPrice(deposit, debt, minCollRatio)
			: null;

	return {
		deposit,
		debt,
		collPrice,
		depositUsd,
		ltv,
		maxLtv,
		maxLtvAllowed,
		maxDebt,
		maxDebtAllowed,
		status,
		liquidationRisk,
		liquidationPrice,
		leverageFactor,
		depositPreLeverage
	};
}

/**
 * The liquidation risk of a position, on the one scale every page uses: its
 * LTV against the branch's maximum, 1 / MCR. Debt against no collateral is
 * liquidatable. null without a price.
 */
export function getPositionRisk(
	collateral: number,
	debt: number,
	price: number | null,
	branchId: number
): RiskLevel | null {
	if (price === null) return null;
	const value = collateral * price;
	if (!(value > 0)) return debt > 0 ? 'liquidatable' : 'low';
	return getLiquidationRisk(debt / value, 1 / getBranchMCR(branchId));
}

/** What RiskBadge shows; it calls a liquidatable position "critical" */
export type RiskBadgeLevel = 'low' | 'medium' | 'high' | 'critical';

export function toRiskBadgeLevel(risk: RiskLevel): RiskBadgeLevel {
	return risk === 'liquidatable' ? 'critical' : risk;
}

/**
 * Get redemption risk level based on position in the sorted troves list
 *
 * @param debtInFront - Total debt of troves with lower interest rates
 * @param totalDebt - Total system debt
 * @returns Risk level for redemption exposure
 */
export function getRedemptionRisk(
	debtInFront: number,
	totalDebt: number
): 'low' | 'medium' | 'high' {
	if (totalDebt <= 0) {
		return 'low'; // No debt means no redemption risk
	}

	const debtInFrontRatio = debtInFront / totalDebt;

	if (debtInFrontRatio > REDEMPTION_RISK.low) {
		return 'low';
	}
	if (debtInFrontRatio > REDEMPTION_RISK.medium) {
		return 'medium';
	}
	return 'high';
}

/**
 * A branch's entry in a ratio table. A branch the table lacks throws: a
 * guessed ratio would pass for the real one in every check built on it
 * (liquidation price, risk badges, what a form lets through).
 */
function branchRatio(table: Record<number, number>, branchId: number, name: string): number {
	const ratio = table[branchId];
	if (ratio === undefined) throw new Error(`No ${name} is known for branch ${branchId}`);
	return ratio;
}

/**
 * Get the MCR for a branch
 */
export function getBranchMCR(branchId: number): number {
	return branchRatio(BRANCH_MCR, branchId, 'MCR');
}

/**
 * The lowest collateral ratio an operation may leave a trove at: the branch
 * MCR, plus BCR for a trove in a batch. Liquidation is at MCR either way.
 */
export function getMinCollateralRatio(branchId: number, inBatch: boolean): number {
	const ratio = getBranchMCR(branchId) + (inBatch ? branchRatio(BRANCH_BCR, branchId, 'BCR') : 0);
	// 1.1 + 0.1 is 1.2000000000000002 in floating point
	return Math.round(ratio * 1000) / 1000;
}

// ===== redemptionSimulation =====

// What the redemption rules say: the limits, and the arithmetic over a simulation
// (the simulation itself is read in truncate.ts)

/**
 * Default max iterations per collateral branch for redemptions.
 * Matches the reference frontend (REDEMPTION_MAX_ITERATIONS_PER_COLL).
 */
export const REDEMPTION_MAX_ITERATIONS_PER_COLL = 25;

/**
 * Accepted slippage on the redemption fee and received collateral:
 * 0.1%, 18 decimals. Matches the reference frontend.
 */
export const REDEMPTION_SLIPPAGE_TOLERANCE = 10n ** 15n;

/**
 * Shortfall below which a simulation's truncatedBold is treated as equal to
 * the requested amount: truncateRedemption's proportional split rounds down,
 * so it routinely returns a few wei less than the input even when no
 * iteration cap was hit. 100 wei, matches the reference frontend
 * (TRUNCATED_THRESHOLD).
 */
export const REDEMPTION_TRUNCATION_DUST = 100n;

/**
 * The BOLD amount a redemption must be capped at, or null if no capping
 * applies. On-chain the fee rate is computed from the ATTEMPTED amount, so
 * submitting more than the iteration limit can redeem either overpays the
 * fee on everything redeemed or reverts on the max-fee check — requests must
 * be capped at the simulated truncatedBold.
 */
export function getTruncatedAmount(requested: bigint, truncatedBold: bigint): bigint | null {
	return requested - truncatedBold > REDEMPTION_TRUNCATION_DUST ? truncatedBold : null;
}

export interface RedemptionSimulation {
	// BOLD that can actually be redeemed with the given iteration limit
	truncatedBold: bigint;
	// Redemption rate that would apply (18 decimals)
	feePct: bigint;
	// Collateral received per branch, indexed by branch id (18 decimals)
	collRedeemed: bigint[];
}

/**
 * Convert redemption rate to percentage
 * @param rate - Rate as bigint (18 decimals)
 * @returns Rate as percentage (e.g., 0.5 for 0.5%)
 */
export function redemptionRateToPercent(rate: bigint): number {
	return Number(rate) / 1e16; // Convert from 18 decimals to percentage
}

// ===== redemptionQuote =====

// The redeem page's money logic: which simulation a submit may use, how much
// BOLD it sends, and whether it may be sent at all. The simulation carries the
// fee and the per-branch collateral floors the flow signs, so pairing an
// amount with a simulation run for a different amount would sign terms the
// user never saw.

const ONE = 10n ** 18n;

/** A simulation together with the inputs it was run for */
export interface RedemptionQuote {
	amount: bigint;
	iterations: number;
	simulation: RedemptionSimulation;
}

/** The quote's simulation if it was run for exactly these inputs, otherwise null */
export function simulationFor(
	quote: RedemptionQuote | null,
	amount: bigint,
	iterations: number
): RedemptionSimulation | null {
	return quote !== null && quote.amount === amount && quote.iterations === iterations
		? quote.simulation
		: null;
}

interface RedemptionPlan {
	/** What the transaction sends: the request, capped at truncatedBold when the iteration limit applies */
	submitAmount: bigint;
	/** The iteration limit cuts the request down (more iterations may raise it) */
	isTruncated: boolean;
	/** No branch has anything redeemable: truncatedBold is 0, or there are no floors */
	nothingRedeemable: boolean;
	/** The fee on the redeemed BOLD, in BOLD (18 decimals) */
	feeBold: bigint;
}

/**
 * What a redemption of `requested` BOLD will do under `simulation`. On chain
 * the fee rate is set by the attempted amount, so a request above what the
 * iterations can redeem is capped at truncatedBold rather than sent whole.
 */
export function planRedemption(
	requested: bigint,
	simulation: RedemptionSimulation
): RedemptionPlan {
	const truncated = getTruncatedAmount(requested, simulation.truncatedBold);
	return {
		submitAmount: truncated ?? requested,
		isTruncated: truncated !== null,
		nothingRedeemable: simulation.collRedeemed.length === 0 || simulation.truncatedBold === 0n,
		feeBold: (simulation.truncatedBold * simulation.feePct) / ONE
	};
}

/** Whether the plan may be submitted by an account holding `balance` BOLD (null: not read) */
export function canSubmitRedemption(plan: RedemptionPlan, balance: bigint | null): boolean {
	return (
		!plan.nothingRedeemable &&
		plan.submitAmount > 0n &&
		balance !== null &&
		plan.submitAmount <= balance
	);
}

// ===== constants =====

// Shared protocol constants for transaction flows.

// ETH gas compensation required by BorrowerOperations / the zappers when
// opening a trove. Enforced exactly on-chain (Constants.sol:13 = 0.0375 ether;
// LeverageWETHZapper requires msg.value == ETH_GAS_COMPENSATION + collAmount).
// Kept here so the borrow and leverage flows can't drift to different values.
export const ETH_GAS_COMPENSATION = 37500000000000000n; // 0.0375 * 1e18

// ===== feeRules =====

// What the protocol charges for changing an interest rate, and the headroom put
// over a predicted fee. Pure; the predictions themselves are fees.ts.

/**
 * Window after a rate change during which another one is charged an upfront
 * fee (Constants.sol INTEREST_RATE_ADJ_COOLDOWN = 7 days), in seconds.
 */
export const INTEREST_RATE_ADJ_COOLDOWN_SECONDS = 7n * 24n * 60n * 60n;

/**
 * Seconds until a trove may change its interest rate free of the upfront fee,
 * or 0 once the cooldown has elapsed.
 *
 * Null while either time is unknown, rather than a guess that the change is
 * free.
 *
 * @param lastAdjTime - Unix seconds of the last rate adjustment (TroveManager.getLatestTroveData)
 * @param blockTime - the chain's time, which BorrowerOperations compares it
 *   with; never this device's, which may be ahead of it
 */
export function secondsUntilRateAdjFree(
	lastAdjTime: bigint | null,
	blockTime: bigint | null
): bigint | null {
	if (lastAdjTime === null || blockTime === null) return null;
	const freeAt = lastAdjTime + INTEREST_RATE_ADJ_COOLDOWN_SECONDS;
	return freeAt > blockTime ? freeAt - blockTime : 0n;
}

// Headroom over a predicted upfront fee: the fee keeps accruing with the
// branch's average interest rate between prediction and transaction
// inclusion, so the on-chain cap has to sit above the predicted figure or
// the transaction reverts UpfrontFeeTooHigh on an ordinary delay.
const FEE_HEADROOM_NUMERATOR = 110n;
const FEE_HEADROOM_DENOMINATOR = 100n;

/**
 * A predicted upfront fee plus 10% headroom, for use as `maxUpfrontFee`.
 *
 * Preferred over maxUint256 (what the reference frontend passes): the user is
 * shown the predicted fee before signing, so the cap keeps what they actually
 * pay within a bounded distance of that number instead of leaving it open.
 */
export function withFeeHeadroom(predictedFee: bigint): bigint {
	return (predictedFee * FEE_HEADROOM_NUMERATOR) / FEE_HEADROOM_DENOMINATOR;
}

// ===== governanceStatus =====

// Shared initiative-status helpers
//
// Single source of truth for mapping the Governance contract's numeric
// initiative state and deciding what an initiative's status allows: new
// vote allocations may only go to active initiatives, while votes on
// inactive ones must be reset (never re-submitted).

export function initiativeStatusFromNumber(status: number): InitiativeStatus {
	const statuses: Record<number, InitiativeStatus> = {
		0: 'nonexistent',
		1: 'warmup',
		2: 'skip',
		3: 'claimable',
		4: 'claimed',
		5: 'unregisterable',
		6: 'disabled'
	};
	return statuses[status] ?? 'nonexistent';
}

/**
 * An initiative can receive new allocations only in these states; votes on
 * inactive initiatives must be reset, not re-allocated.
 */
export function isInitiativeStatusActive(status: InitiativeStatus): boolean {
	return (
		status !== 'disabled' &&
		status !== 'nonexistent' &&
		status !== 'unregisterable' &&
		status !== 'warmup'
	);
}

/** Display labels for initiative statuses */
export const INITIATIVE_STATUS_LABELS: Record<InitiativeStatus, string> = {
	skip: 'Active',
	claimable: 'Active',
	claimed: 'Active',
	warmup: 'Warm-up period',
	unregisterable: 'Unregistering',
	disabled: 'Disabled',
	nonexistent: 'Inactive'
};

/** Seconds in an epoch: 7 days */
export const EPOCH_DURATION = 604_800n;

/** Seconds into an epoch after which upvotes are refused: 6 of its 7 days */
export const EPOCH_VOTING_CUTOFF = 518_400n;

/**
 * The epoch's period at the chain's time: voting for its first 6 days, then
 * the cutoff, as Governance checks it (`secondsWithinEpoch() > EPOCH_VOTING_CUTOFF`).
 */
export function governancePeriodAt(epochStart: bigint, blockTime: bigint): GovernancePeriod {
	return blockTime - epochStart > EPOCH_VOTING_CUTOFF ? 'cutoff' : 'voting';
}

/**
 * During the governance voting cutoff period the protocol forbids CREATING or
 * INCREASING an upvote ("for"); only downvotes (vetoes) and reductions of an
 * existing upvote remain allowed. The "For" button must therefore be disabled
 * during cutoff unless the user already holds a "for" allocation on this
 * initiative (which they may only reduce or clear).
 */
export function cutoffForButtonDisabled(isCutoff: boolean, currentVote: Vote | null): boolean {
	return isCutoff && currentVote !== 'for';
}

/**
 * True when a proposed allocation is an illegal upvote during cutoff — i.e. a
 * new "for" vote, or an increase of an existing "for" vote above its current
 * on-chain share. Shares are in basis points of the user's stake (0..10000),
 * as integers. Vetoes and upvote reductions (proposedShare <= current
 * for-share) are always legal.
 */
export function isCutoffIllegalUpvote(
	current: { vote: Vote | null; share: number } | undefined,
	proposedVote: Vote | null,
	proposedShare: number
): boolean {
	if (proposedVote !== 'for') return false;
	const currentForShare = current?.vote === 'for' ? current.share : 0;
	return proposedShare > currentForShare;
}

// ===== legacyClosing =====

// Closing a legacy loan: which way it can be closed, and why it can't be. Pure;
// the positions themselves are read in positions.ts.

/**
 * How a legacy trove can be closed, if at all:
 * - zapper: through the zapper it was opened with, its remove manager and
 *   receiver, which pays the collateral out as ETH (or the LST plus ETH)
 * - borrowerOperations: directly, since it has no remove manager
 * - unknownManager: its remove manager is a contract this app doesn't know
 *   (decision P2: refused)
 * - lastTrove: the legacy contracts never close a branch's last trove, shut
 *   down or not (OnlyOneTroveLeft). The current ones do once the branch has
 *   shut down, a rule they were given after Legacy was deployed.
 */
type LegacyCloseRoute =
	| { kind: 'zapper'; zapper: Address }
	| { kind: 'borrowerOperations' }
	| { kind: 'unknownManager'; manager: Address }
	| { kind: 'lastTrove' };

export interface LegacyTrove {
	branchId: LegacyBranchId;
	troveId: bigint;
	debt: bigint;
	coll: bigint;
	/** TroveManager status: 1 active, 4 zombie */
	status: number;
	/** Whether its branch has shut down, where no more interest is charged */
	shutDown: boolean;
	/** The troves its branch still has, this one among them */
	leftOnBranch: bigint;
	close: LegacyCloseRoute;
}

/** The zappers a trove on this legacy branch may have been opened through */
function legacyZappers(branchId: LegacyBranchId): Address[] {
	const branch = LEGACY.BRANCHES[branchId];
	return [branch.LEVERAGE_ZAPPER, ...branch.OTHER_ZAPPERS];
}

/** See LegacyCloseRoute */
export function legacyCloseRoute(
	branchId: LegacyBranchId,
	troveCount: bigint,
	removeManager: Address,
	receiver: Address
): LegacyCloseRoute {
	if (troveCount <= 1n) return { kind: 'lastTrove' };
	if (isAddressEqual(removeManager, zeroAddress)) return { kind: 'borrowerOperations' };
	const zapper = legacyZappers(branchId).find(
		(z) => isAddressEqual(z, removeManager) && isAddressEqual(z, receiver)
	);
	return zapper ? { kind: 'zapper', zapper } : { kind: 'unknownManager', manager: removeManager };
}

/**
 * The BOLD a close repaid from the wallet needs: it burns the whole debt as of
 * the block it lands in, and interest adds to it until then, so 0.1% over the
 * debt read (days of interest at usual rates). Short of it, a close that
 * approves BOLD first pays for the approval and then reverts. A branch that has
 * shut down charges no more interest: there the debt read is what is burned.
 */
export function closeBoldNeeded(debt: bigint, shutDown: boolean): bigint {
	return shutDown ? debt : debt + debt / 1000n;
}

/** Why a legacy trove can't be closed from here, or null when it can */
export function legacyCloseBlocker(
	trove: Pick<LegacyTrove, 'branchId' | 'debt' | 'shutDown' | 'close'>,
	boldBalance: bigint
): string | null {
	switch (trove.close.kind) {
		case 'lastTrove':
			return `This is the last loan on the legacy ${LEGACY.BRANCHES[trove.branchId].name} branch, and the legacy protocol never closes a branch's last loan.`;
		case 'unknownManager':
			return 'This loan was opened through a contract this app doesn\u2019t know, so it can\u2019t close it.';
	}
	if (boldBalance < closeBoldNeeded(trove.debt, trove.shutDown)) {
		const interest = trove.shutDown ? '' : ' and the interest until it lands, 0.1% more';
		const debt = formatAmount(trove.debt, { rounding: 'up' });
		return `Closing it repays ${debt} legacy BOLD${interest}, and this account has ${formatAmount(boldBalance, { rounding: 'down' })}.`;
	}
	return null;
}

/**
 * What the owner of one of a legacy branch's last two troves should know while
 * either can still be closed, null for any other: whichever is second never can
 * be (`lastTrove`)
 */
export function legacyLastLoanWarning(
	trove: Pick<LegacyTrove, 'branchId' | 'leftOnBranch'>
): string | null {
	if (trove.leftOnBranch !== 2n) return null;
	return `Only two loans are left on the legacy ${LEGACY.BRANCHES[trove.branchId].name} branch. Once either is closed, the other can\u2019t be: the legacy protocol never closes a branch\u2019s last loan.`;
}

// ===== stabilityPool =====

// What a Stability Pool deposit or withdrawal leaves: the user's deposit
// and the pool's total, as StabilityPool.sol computes them.

/**
 * provideToSP(topUp, false), which is how Heavy deposits, keeps the yield
 * gain in the deposit: newDeposit = compounded + topUp + yield. withdrawFromSP
 * keeps it unless it claims, and withdraws at most the deposit. The pool
 * total moves by the same amounts (_updateTotalBoldDeposits).
 */
export function previewSpChange(
	position: {
		/** getCompoundedBoldDeposit */
		deposit: bigint;
		/** getDepositorYieldGain: BOLD yield not yet paid out */
		yieldGain: bigint;
	},
	poolTotal: bigint,
	change: { kind: 'deposit'; amount: bigint } | { kind: 'withdraw'; amount: bigint; claim: boolean }
): { deposit: bigint; poolTotal: bigint } {
	if (change.kind === 'deposit') {
		const added = change.amount + position.yieldGain;
		return { deposit: position.deposit + added, poolTotal: poolTotal + added };
	}
	const withdrawn = change.amount < position.deposit ? change.amount : position.deposit;
	const kept = change.claim ? 0n : position.yieldGain;
	const total = poolTotal + kept - withdrawn;
	return {
		deposit: position.deposit - withdrawn + kept,
		poolTotal: total > 0n ? total : 0n
	};
}

/** The deposit's share of the pool, as a 1e18 fraction; null for an empty pool */
export function poolShare(deposit: bigint, poolTotal: bigint): bigint | null {
	return poolTotal > 0n ? (deposit * 10n ** 18n) / poolTotal : null;
}

// ===== troveStatus =====

/**
 * Statuses a trove can hold while it still exists on-chain with collateral and
 * debt. `redeemed` is set by the subgraph on *any* redemption, including a
 * partial one that leaves the loan open — so it is a live loan, not a closure.
 */
export function isLiveTroveStatus(status: TroveStatus): boolean {
	return status === 'active' || status === 'redeemed';
}

// ===== urgentRedemption =====

/** Collateral bonus applied to urgent redemptions: 2%, 18 decimals */
const URGENT_REDEMPTION_BONUS = 2n * 10n ** 16n;

/** 1 + bonus = 1.02, 18 decimals */
export const URGENT_REDEMPTION_BONUS_MULTIPLIER = ONE + URGENT_REDEMPTION_BONUS;

export interface RedeemableTrove {
	troveId: bigint;
	debt: bigint;
	coll: bigint;
	interestRate: bigint;
}

export type TroveWithICR = RedeemableTrove & { icr: bigint };

interface TroveSelectionResult {
	selectedTroves: TroveWithICR[];
	totalDebt: bigint;
	totalColl: bigint;
	actualBoldToRedeem: bigint;
	isAmountCapped: boolean;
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
 * with the 2% bonus baked into the exchange rate. `trovesDrawnOn` counts the
 * ones the amount reaches: the contract goes down the list it is given and
 * stops where the BOLD runs out.
 */
export function calculateRedemptionOutput(
	selectedTroves: TroveWithICR[],
	boldAmount: bigint,
	price: bigint
): { collateral: bigint; collateralWithoutBonus: bigint; bonus: bigint; trovesDrawnOn: number } {
	if (price === 0n || selectedTroves.length === 0) {
		return { collateral: 0n, collateralWithoutBonus: 0n, bonus: 0n, trovesDrawnOn: 0 };
	}

	let totalCollateral = 0n;
	let remainingBold = boldAmount;
	let trovesDrawnOn = 0;

	for (const trove of selectedTroves) {
		if (remainingBold <= 0n) break;

		let boldFromTrove = trove.debt < remainingBold ? trove.debt : remainingBold;
		let collFromTrove = (boldFromTrove * URGENT_REDEMPTION_BONUS_MULTIPLIER) / price;
		if (collFromTrove >= trove.coll) {
			// Collateral-limited trove: take all of it, absorbing only the
			// BOLD its collateral is worth net of the bonus
			collFromTrove = trove.coll;
			boldFromTrove = (trove.coll * price) / URGENT_REDEMPTION_BONUS_MULTIPLIER;
		}

		totalCollateral += collFromTrove;
		remainingBold -= boldFromTrove;
		if (boldFromTrove > 0n) trovesDrawnOn += 1;
	}

	const collateralWithoutBonus = ((boldAmount - remainingBold) * ONE) / price;

	return {
		collateral: totalCollateral,
		collateralWithoutBonus,
		bonus: totalCollateral - collateralWithoutBonus,
		trovesDrawnOn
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

// ===== votingPower =====

// Voting power: what a stake counts for at an instant, and its share of all of it

// Precision of the voting-power share: shown to 4 decimals of a percent
const SHARE_SCALE = 10n ** 12n;

// Calculate voting power: votingPower(t) = lqty * t - offset
export function votingPower(
	stakedLQTY: bigint,
	offset: bigint,
	timestampInSeconds: bigint
): bigint {
	return stakedLQTY * timestampInSeconds - offset;
}

/**
 * A stake's share of all staked voting power at one instant, or null when
 * nothing is staked. The total is every staked LQTY, allocated or not, as
 * upstream has it.
 */
export function votingPowerShare(
	user: { stakedLQTY: bigint; stakedOffset: bigint },
	total: { lqty: bigint; offset: bigint },
	blockTime: bigint
): number | null {
	const all = votingPower(total.lqty, total.offset, blockTime);
	if (all <= 0n) return null;
	const own = votingPower(user.stakedLQTY, user.stakedOffset, blockTime);
	return Number((own * SHARE_SCALE) / all) / Number(SHARE_SCALE);
}

// ===== unstaking =====

// What unstaking LQTY does to the votes cast with it

/** How a partial unstake treats the account's votes */
export type UnstakingStrategy =
	/** Unallocated LQTY covers it: just withdraw */
	| { kind: 'withdraw' }
	/** Reset every vote, then withdraw */
	| { kind: 'reset' }
	/** Reset, vote again with what may stay, scaled to the remaining stake, then withdraw */
	| {
			kind: 'reallocate';
			allocations: InitiativeAllocation[];
	  };

/**
 * Decide how a partial unstake must handle existing vote allocations.
 * Withdrawing only draws from unallocated LQTY, so when it doesn't cover the
 * amount, allocations must be reset — and re-allocations may only target
 * initiatives still in an active state, scaled down to the remaining stake.
 */
export function calculateUnstakingStrategy(
	userStates: Pick<GovernanceUserState, 'unallocatedLQTY' | 'stakedLQTY'>,
	nonZeroAllocations: UserAllocation[],
	unstakeAmount: bigint,
	initiativeStates: Record<Address, { status: InitiativeStatus }>
): UnstakingStrategy {
	const { unallocatedLQTY, stakedLQTY } = userStates;
	const remainingStakedLQTY = stakedLQTY - unstakeAmount;

	if (nonZeroAllocations.length === 0 || unallocatedLQTY >= unstakeAmount) {
		return { kind: 'withdraw' };
	}

	const activeAllocations = nonZeroAllocations.filter((allocation) => {
		const state = initiativeStates[allocation.initiative];
		return state !== undefined && isInitiativeStatusActive(state.status);
	});

	if (activeAllocations.length === 0) {
		return { kind: 'reset' };
	}

	const activeAllocatedTotal = activeAllocations.reduce(
		(sum, allocation) => sum + allocation.voteLQTY + allocation.vetoLQTY,
		0n
	);

	const needsScaling = remainingStakedLQTY < activeAllocatedTotal;
	const newAllocations: InitiativeAllocation[] = [];

	for (const allocation of activeAllocations) {
		const previousLQTY = allocation.voteLQTY + allocation.vetoLQTY;
		const amount = needsScaling
			? (previousLQTY * remainingStakedLQTY) / activeAllocatedTotal
			: previousLQTY;
		// Scaled-to-zero entries would revert allocateLQTY ("Governance:
		// voting nothing") and take the whole multiDelegateCall down with them
		if (amount === 0n) continue;
		newAllocations.push({
			initiative: allocation.initiative,
			vote: allocation.voteLQTY > allocation.vetoLQTY ? 'for' : 'against',
			amount
		});
	}

	if (newAllocations.length === 0) {
		return { kind: 'reset' };
	}

	return { kind: 'reallocate', allocations: newAllocations };
}

/**
 * What unstaking `amount` does to the account's votes, for the form to say
 * before it is sent. The same decision the unstake step makes, from what the
 * state objects already hold: 'none' when no vote is touched, 'reset' when
 * every vote is cleared, 'recast' when they are cleared and cast again on the
 * initiatives still open (scaled to what remains), and 'unknown' when the
 * initiatives' states haven't loaded, so the answer could be either.
 */
export function unstakeVoteEffect(
	userState: GovernanceUserState,
	states: Record<Address, { status: InitiativeStatus }>,
	amount: bigint
): 'none' | 'reset' | 'recast' | 'unknown' {
	const allocated = userState.allocations.filter((a) => a.voteLQTY + a.vetoLQTY > 0n);
	// Withdrawing draws from unallocated LQTY first
	if (allocated.length === 0 || userState.unallocatedLQTY >= amount) return 'none';
	// A full unstake resets every vote; nothing may stay
	if (amount >= userState.stakedLQTY) return 'reset';
	if (allocated.some((a) => !(a.initiative in states))) return 'unknown';
	const strategy = calculateUnstakingStrategy(userState, allocated, amount, states);
	return strategy.kind === 'reallocate' ? 'recast' : strategy.kind === 'reset' ? 'reset' : 'none';
}
