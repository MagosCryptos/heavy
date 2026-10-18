import { gql } from 'graphql-request';

/** The Graph's hard ceiling on `first` for a single query. */
export const BRACKETS_PAGE_SIZE = 1000;

// One page of interest rate brackets.
//
// Paginated by `id_gt` rather than `skip`: the bracket count is unbounded in
// principle (0.1%-wide buckets across 0.5%-250%, on every branch), a single
// `first: 1000` silently dropped everything past the cap, and `skip` has its
// own ceiling. Keyset pagination over the id has neither limit, and the id is
// "collIndex:rateFloored" so ordering by it groups each branch's brackets
// together in ascending rate order.
//
// Callers must loop until a page comes back short — see fetchAllInterestRateBrackets.
export const INTEREST_RATE_BRACKETS_PAGE = gql`
	query InterestRateBracketsPage($first: Int!, $lastId: ID!) {
		interestRateBrackets(
			first: $first
			where: { totalDebt_gt: 0, id_gt: $lastId }
			orderBy: id
			orderDirection: asc
		) {
			id
			collateral {
				collIndex
			}
			rate
			totalDebt
		}
	}
`;

// Query collateral info
export const COLLATERALS = gql`
	query Collaterals {
		collaterals {
			id
			collIndex
			minCollRatio
		}
	}
`;

// Response types
export interface InterestRateBracket {
	/** "collIndex:rateFloored" — the pagination cursor */
	id: string;
	collateral: {
		collIndex: number;
	};
	rate: string;
	totalDebt: string;
}

export interface InterestRateBracketsResponse {
	interestRateBrackets: InterestRateBracket[];
}

export interface CollateralInfo {
	id: string;
	collIndex: number;
	minCollRatio: string;
}

export interface CollateralsResponse {
	collaterals: CollateralInfo[];
}

// Aggregated protocol stats
export interface BranchStats {
	collateralIndex: number;
	collateralSymbol: string;
	/**
	 * The branch's entire debt on the chain, accrued interest included
	 * (TroveManager.getEntireBranchDebt); null when it could not be read. The
	 * subgraph's brackets hold each trove's debt as last recorded, which runs
	 * 0.04% to 0.55% below this (2026-10-19).
	 */
	totalDebt: bigint | null;
	/** null when the branch's count could not be read */
	activeTroves: number | null;
	minCollRatio: number; // As percentage (e.g., 110 for 110%)
}

export interface ProtocolStats {
	branches: BranchStats[];
	/** null when any branch's debt could not be read */
	totalDebt: bigint | null;
	/** null when any branch's count could not be read */
	totalActiveTroves: number | null;
}
