// Loan view model for the /loan routes
//
// Loan carries raw 18-decimal bigints and subgraph identifiers;
// the loan pages need display numbers, the numeric trove id for on-chain
// calls (the subgraph `id` is a composite string BigInt() cannot parse),
// and the branch id under its tx-layer name. Values here are display-only
// precision — never convert them back into on-chain amounts.

import type { BranchId, Loan } from '#lib/types/index.js';
import type { LoanMode } from '#lib/utils/loanMode.js';
import {
	getBranchMCR,
	getLiquidationPrice,
	getLtv,
	getPositionRisk,
	isLiveTroveStatus,
	secondsUntilRateAdjFree,
	toRiskBadgeLevel,
	type RiskBadgeLevel
} from '#lib/internals/protocol/rules.js';

export interface LoanView {
	/** Composite subgraph id — display/lookup only, not BigInt-parseable */
	id: string;
	/** Numeric trove id as string — what transaction flows expect */
	troveId: string;
	branchId: BranchId;
	collateralSymbol: string;
	collateralAmount: number;
	debtAmount: number;
	/** Percent, e.g. 5.5 for 5.5% */
	interestRate: number;
	batchManager: string | null;
	/** null while no live price is available, or with no collateral — never a guessed value */
	ltv: number | null;
	liquidationPrice: number;
	/** null while no live price is available */
	riskLevel: RiskBadgeLevel | null;
}

/**
 * What a loan tab's form reads of the loan on screen: the layout provides it
 * (`getLoanContext()`), and a form model takes it as a getter so that it
 * follows the loan as the layout loads or re-reads it.
 */
export interface LoanScope {
	/** The loan as the subgraph and the chain have it; null while none is loaded (`loan` is then a placeholder) */
	trove: Loan | null;
	loan: LoanView;
	/**
	 * Whether the loan's debt and collateral are from the last on-chain
	 * read, rather than the subgraph's (which lag) or an older read. What
	 * sizes or checks a transaction from them waits for this.
	 */
	liveFigures: boolean;
	/** Whether the leverage zapper can lever this loan; null while unknown */
	leverable: boolean | null;
	/** Shown as a BOLD loan or as a Multiply position (display only) */
	mode: LoanMode;
}

/** What a child route of /loan reads of the loan it is about: the layout gives it (`getLoanContext()`) */
export interface LoanContext extends LoanScope {
	/** The leverable read failed, and the subgraph doesn't flag the loan */
	leverableFailed: boolean;
	retryLeverable: () => void;
	/** The tab /loan opens on; null while that isn't known yet */
	defaultTab: 'colldebt' | 'leverage' | null;
}

export function buildLoanView(trove: Loan, price: number | undefined): LoanView {
	const collateralAmount = Number(trove.deposit) / 1e18;
	const debtAmount = Number(trove.debt) / 1e18;
	// Without a live price, LTV and risk are unknown — surface that rather
	// than computing misleading numbers from a placeholder price
	const ltvFraction = price !== undefined ? getLtv(collateralAmount, debtAmount, price) : null;
	const ltv = ltvFraction === null ? null : ltvFraction * 100;
	// Liquidation threshold is the branch MCR (110% ETH, 120% LSTs) —
	// price-independent
	const liquidationPrice =
		getLiquidationPrice(collateralAmount, debtAmount, getBranchMCR(trove.collateralIndex)) ?? 0;
	// The same MCR-relative scale as every other page
	const risk = getPositionRisk(collateralAmount, debtAmount, price ?? null, trove.collateralIndex);
	const riskLevel = risk === null ? null : toRiskBadgeLevel(risk);

	return {
		id: trove.id,
		troveId: trove.troveId,
		branchId: trove.collateralIndex,
		collateralSymbol: trove.collateralSymbol,
		collateralAmount,
		debtAmount,
		interestRate: trove.interestRatePercent,
		batchManager: trove.batchManager,
		ltv,
		liquidationPrice,
		riskLevel
	};
}

/**
 * A loan as a `PositionCard` shows it, for every page that lists loans: the
 * page adds where the card leads. A redemption is said on the card, since the
 * risk beside it is low then (the debt was repaid), while the rate of a loan
 * left under the minimum debt is locked until its owner acts.
 */
export function loanCard(trove: Loan, price: number | undefined) {
	const view = buildLoanView(trove, price);
	return {
		type: 'borrow' as const,
		collateralSymbol: view.collateralSymbol,
		collateralAmount: view.collateralAmount,
		debtAmount: view.debtAmount,
		interestRate: view.interestRate,
		ltv: view.ltv,
		riskLevel: view.riskLevel,
		tag: trove.isZombie ? 'Redeemed below minimum' : trove.status === 'redeemed' ? 'Redeemed' : null
	};
}

/** The loans still open: active, or partly redeemed. A closed or liquidated one is history. */
export function liveLoans(troves: Loan[]): Loan[] {
	return troves.filter((trove) => isLiveTroveStatus(trove.status));
}

/**
 * Where a loan stands against the 7-day cooldown after its last interest-rate
 * change, inside which another change (or joining a batch) pays an upfront
 * fee, at the chain's time (`blockTime`). `known` is false until the live read
 * has landed (before it the time in hand is the subgraph's, which can trail a
 * recent change) and the chain's time with it.
 */
export function rateCooldown(
	lastAdjustedAt: bigint | null,
	blockTime: bigint | null
): {
	known: boolean;
	running: boolean;
	over: boolean;
	/** "6d 1h", "5h 30m", "42m"; null unless it is running */
	remaining: string | null;
} {
	const secondsLeft = secondsUntilRateAdjFree(lastAdjustedAt, blockTime);
	if (secondsLeft === null) return { known: false, running: false, over: false, remaining: null };
	if (secondsLeft === 0n) return { known: true, running: false, over: true, remaining: null };
	const total = Number(secondsLeft);
	const days = Math.floor(total / 86400);
	const hours = Math.floor((total % 86400) / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	return {
		known: true,
		running: secondsLeft > 0n,
		over: false,
		remaining: days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
	};
}
