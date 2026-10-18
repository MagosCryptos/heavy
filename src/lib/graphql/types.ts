// GraphQL response types based on subgraph schema

import type { BranchId } from '#lib/types/index.js';
import { toBranchId } from '#lib/web3/env.js';

// Mirrors the subgraph's TroveStatus enum exactly (schema.graphql). These are
// NOT the contract's Status names — the contract distinguishes closedByOwner /
// closedByLiquidation / zombie, while the subgraph collapses closures and marks
// any redemption, partial or full, as `redeemed`. Naming these after the
// contract is what previously hid partially-redeemed loans from the UI.
export type TroveStatus = 'active' | 'closed' | 'liquidated' | 'redeemed';

/**
 * Statuses a trove can hold while it still exists on-chain with collateral and
 * debt. `redeemed` is set by the subgraph on *any* redemption, including a
 * partial one that leaves the loan open — so it is a live loan, not a closure.
 */
export function isLiveTroveStatus(status: TroveStatus): boolean {
	return status === 'active' || status === 'redeemed';
}

export interface Collateral {
	id: string;
	collIndex: number;
	minCollRatio: string;
}

export interface InterestBatch {
	id: string;
	batchManager: string;
	debt: string;
	coll: string;
	annualInterestRate: string;
	annualManagementFee: string;
	collateral?: {
		collIndex: number;
	};
}

// Response types for batch queries
export interface InterestBatchesResponse {
	interestBatches: InterestBatch[];
}

export interface Trove {
	id: string;
	troveId: string;
	borrower: string;
	status: TroveStatus;
	collateral: {
		id: string;
		collIndex: number;
	};
	deposit: string;
	debt: string;
	stake: string;
	interestRate: string;
	interestBatch: InterestBatch | null;
	createdAt: string;
	updatedAt: string;
	closedAt: string | null;
	mightBeLeveraged: boolean;
	// Redemptions since the owner last acted on the trove, which the subgraph
	// counts from that action (TroveManager.mapping.ts). Only the account
	// query asks for them; a trove listed from the chain has none.
	lastUserActionAt?: string;
	redemptionCount?: number;
	redeemedColl?: string;
	redeemedDebt?: string;
}

// Query response types
export interface TrovesByAccountResponse {
	troves: Trove[];
}

// Formatted types for UI consumption
export interface FormattedTrove {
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

export interface TroveRedemptions {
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
 * The branch a subgraph trove is on. Throws for one this deployment has no
 * branch for: the subgraph is configured for the deployment, so that is a
 * wrong subgraph, and nothing can be done with such a loan (there are no
 * contracts for it). The troves stores drop those rows as they arrive
 * (knownBranchTroves).
 */
export function troveBranch(trove: Trove): BranchId {
	const branchId = toBranchId(trove.collateral.collIndex);
	if (branchId === null) {
		throw new Error(
			`Trove ${trove.id} is on collateral index ${trove.collateral.collIndex}, which this deployment has no branch for`
		);
	}
	return branchId;
}

// Helper to convert subgraph trove to formatted trove
export function formatTrove(trove: Trove, collateralSymbols: string[]): FormattedTrove {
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
