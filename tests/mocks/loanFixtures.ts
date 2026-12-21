import type { BranchId, Loan } from '#lib/types/index.js';
import type { LoanScope, LoanView } from '#lib/state/loans/loanView.js';

export const WAD = 10n ** 18n;

/** 10 ETH against 10,000 BOLD at $2,000 (200%), at 5.5%, not in a batch */
export function makeTrove(overrides: Partial<Loan> = {}): Loan {
	return {
		id: '0:123',
		troveId: '123',
		collateralIndex: 0,
		collateralSymbol: 'ETH',
		status: 'active',
		deposit: 10n * WAD,
		debt: 10_000n * WAD,
		interestRate: 55_000000000000000n,
		interestRatePercent: 5.5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		lastInterestRateAdjTime: 0n,
		figures: 'live',
		redemptions: null,
		...overrides
	};
}

/** The same loan on rETH, for what a form must send to the loan's own branch, not to the first */
export const makeRethTrove = (overrides: Partial<Loan> = {}): Loan =>
	makeTrove({ id: '2:123', collateralIndex: 2, collateralSymbol: 'RETH', ...overrides });

export function makeLoan(trove: Loan): LoanView {
	return {
		id: trove.id,
		troveId: trove.troveId,
		branchId: trove.collateralIndex as BranchId,
		collateralSymbol: trove.collateralSymbol,
		collateralAmount: Number(trove.deposit) / 1e18,
		debtAmount: Number(trove.debt) / 1e18,
		interestRate: trove.interestRatePercent,
		batchManager: trove.batchManager,
		ltv: 50,
		liquidationPrice: 1100,
		riskLevel: 'low'
	};
}

/** The layout's loan context for a trove */
export function makeScope(
	trove: Loan = makeTrove(),
	overrides: Partial<LoanScope> = {}
): LoanScope {
	return {
		trove,
		loan: makeLoan(trove),
		liveFigures: true,
		leverable: null,
		mode: 'borrow',
		...overrides
	};
}
