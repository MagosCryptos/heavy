// Loan view model for the /loan routes
//
// FormattedTrove carries raw 18-decimal bigints and subgraph identifiers;
// the loan pages need display numbers, the numeric trove id for on-chain
// calls (the subgraph `id` is a composite string BigInt() cannot parse),
// and the branch id under its tx-layer name. Values here are display-only
// precision — never convert them back into on-chain amounts.

import type { FormattedTrove } from '#lib/graphql/index.js';
import type { BranchId } from '#lib/types/index.js';
import {
	getBranchMCR,
	getLiquidationPrice,
	getLtv,
	getPositionRisk,
	toRiskBadgeLevel,
	type RiskBadgeLevel
} from '#lib/utils/risk.js';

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

export function buildLoanView(trove: FormattedTrove, price: number | undefined): LoanView {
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
		branchId: trove.collateralIndex as BranchId,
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
