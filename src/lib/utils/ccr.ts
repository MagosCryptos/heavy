// The branch-level collateral rules: what BorrowerOperations refuses when a
// branch's total collateral ratio (TCR) is below its critical ratio (CCR),
// or would end up there. Every figure is a 1e18-scaled bigint, as on chain,
// so a change that lands exactly on CCR is judged the way the contract
// judges it. sendChecked's simulation catches all of these anyway; this lets
// a form say why before anything is signed (and before an LST approval is
// mined for a step that would revert).

import { formatNumber } from './format.js';
import { toFloat } from './decimal.js';
import { DECIMAL_PRECISION } from './leverage.js';

/** LiquityMath._computeCR's ratio for zero debt */
const MAX_CR = 2n ** 256n - 1n;

/** A branch's totals, as the safety-mode store last read them */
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

/**
 * - `open`: opening a loan, plain, in a batch or through a zapper
 * - `adjust`: changing collateral or debt, a zombie adjust, a lever up or down
 * - `close`: closing, plain or from collateral
 * - `fee`: a change whose only effect on the totals is an upfront fee (a rate
 *   change inside the cooldown, joining or switching a batch)
 */
export type CcrOperation = 'open' | 'adjust' | 'close' | 'fee';

export type CcrRestrictionCode = 'open' | 'borrow' | 'withdraw' | 'pushBelow' | 'close' | 'fee';

export interface CcrRestriction {
	code: CcrRestrictionCode;
	message: string;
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
 */
export function ccrRestriction(
	operation: CcrOperation,
	totals: BranchTotals | null | undefined,
	change: TroveChange,
	options: { shutDown?: boolean; swap?: boolean } = {}
): CcrRestriction | null {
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
