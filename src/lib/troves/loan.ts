// The loan: what the app knows about one of an account's troves. The subgraph
// says which troves exist; live.ts lays the chain's figures over its record.

import { troveBranch, type Trove, type TroveStatus } from '#lib/internals/graphql/index.js';
import type { BranchId } from '#lib/types/index.js';

/**
 * Statuses a trove can hold while it still exists on-chain with collateral and
 * debt. `redeemed` is set by the subgraph on *any* redemption, including a
 * partial one that leaves the loan open — so it is a live loan, not a closure.
 */
export function isLiveTroveStatus(status: TroveStatus): boolean {
	return status === 'active' || status === 'redeemed';
}

/**
 * A loan as the app shows it: the subgraph's record of a trove, with what the
 * chain says laid over it (live.ts). Raw 18-decimal bigints.
 */
export interface Loan {
	id: string;
	troveId: string;
	collateralIndex: BranchId;
	collateralSymbol: string;
	status: TroveStatus;
	deposit: bigint;
	debt: bigint;
	interestRate: bigint;
	interestRatePercent: number;
	isInBatch: boolean;
	batchManager: string | null;
	createdAt: Date;
	updatedAt: Date;
	mightBeLeveraged: boolean;
	/**
	 * True when the on-chain TroveManager reports status `zombie` (4) — a
	 * redemption pushed the debt under MIN_DEBT. Zombie troves reject
	 * `adjustTrove` and `adjustTroveInterestRate`; they must go through
	 * `adjustZombieTrove`. null until the live read lands.
	 */
	isZombie: boolean | null;
	/**
	 * Unix seconds of the trove's last interest-rate change, from
	 * TroveManager.getLatestTroveData. A further change within
	 * INTEREST_RATE_ADJ_COOLDOWN of it is charged an upfront fee, so the rate
	 * form needs this to say whether a change is free. The subgraph does not
	 * index it — null until the live read lands.
	 */
	lastInterestRateAdjTime: bigint | null;
	/**
	 * Where `debt`, `deposit` and the rate come from, for a trove that still
	 * exists. 'indexed': the subgraph's, which lag the chain (interest accrues
	 * and redistributions land with no event), so they understate the debt;
	 * no on-chain read has landed for this trove. 'live': TroveManager's, as
	 * of the last refresh. 'failed': the last refresh failed for this trove,
	 * so the figures are from an earlier read, or the subgraph's. Anything
	 * that sizes or checks a transaction from them needs 'live'.
	 */
	figures: 'indexed' | 'live' | 'failed';
	/**
	 * The redemptions since the owner last changed the loan, as upstream
	 * shows them on a redeemed loan; null when there were none or the
	 * subgraph didn't say.
	 */
	redemptions: TroveRedemptions | null;
}

interface TroveRedemptions {
	count: number;
	/** The owner's last change to the loan, which the count starts from */
	since: Date;
	/** Debt they repaid, and the collateral they took for it */
	debt: bigint;
	coll: bigint;
}

function readRedemptions(trove: Trove): TroveRedemptions | null {
	if (trove.status !== 'redeemed' || !trove.redemptionCount || !trove.lastUserActionAt) {
		return null;
	}
	return {
		count: trove.redemptionCount,
		since: new Date(Number(trove.lastUserActionAt) * 1000),
		debt: BigInt(trove.redeemedDebt ?? 0),
		coll: BigInt(trove.redeemedColl ?? 0)
	};
}

/**
 * A subgraph trove as a loan whose figures are the subgraph's (`figures:
 * 'indexed'`), and whatever only the chain knows unknown
 */
export function indexedLoan(trove: Trove, collateralSymbols: string[]): Loan {
	const collIndex = troveBranch(trove);

	// A batched trove's rate is the batch's, and the subgraph deliberately
	// zeroes Trove.interestRate once it joins one (TroveManager.mapping.ts:
	// `trove.interestRate = BigInt.zero()` on BatchedTroveUpdated) because the
	// rate is tracked at batch level. Reading the trove field alone reports
	// every delegated loan at 0%, which also feeds redemption risk and the
	// rate comparisons — not just the displayed number.
	const interestRate = trove.interestBatch
		? BigInt(trove.interestBatch.annualInterestRate)
		: BigInt(trove.interestRate);

	return {
		id: trove.id,
		troveId: trove.troveId,
		collateralIndex: collIndex,
		collateralSymbol: collateralSymbols[collIndex] || 'UNKNOWN',
		status: trove.status,
		deposit: BigInt(trove.deposit),
		debt: BigInt(trove.debt),
		interestRate,
		interestRatePercent: (Number(interestRate) / 1e18) * 100,
		isInBatch: trove.interestBatch !== null,
		batchManager: trove.interestBatch?.batchManager || null,
		createdAt: new Date(Number(trove.createdAt) * 1000),
		updatedAt: new Date(Number(trove.updatedAt) * 1000),
		mightBeLeveraged: trove.mightBeLeveraged,
		// Only the chain knows; the subgraph has no zombie state at all
		isZombie: null,
		// Not indexed by the subgraph either — filled from getLatestTroveData
		lastInterestRateAdjTime: null,
		figures: 'indexed',
		redemptions: readRedemptions(trove)
	};
}
