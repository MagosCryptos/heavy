// GraphQL response types based on subgraph schema

import type { BranchId } from '#lib/types/index.js';
import { toBranchId } from '#lib/internals/web3/env.js';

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

interface InterestBatch {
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
