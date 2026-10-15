import { gql } from 'graphql-request';

// All of an account's troves. Closing or liquidating a trove burns its NFT,
// so the subgraph moves the owner to previousOwner and sets borrower to the
// zero address: a liquidated trove, with collateral left to claim, is only
// found by previousOwner (as upstream queries it). `first` is the most the
// subgraph returns; its default is 100, and an account holds far fewer live
// troves than that (the chain's count backs the live ones: findUnindexed).
export const TROVES_BY_ACCOUNT = gql`
	query TrovesByAccount($borrower: String!) {
		troves(
			where: { or: [{ borrower: $borrower }, { previousOwner: $borrower, status: liquidated }] }
			first: 1000
			orderBy: updatedAt
			orderDirection: desc
		) {
			id
			troveId
			borrower
			status
			collateral {
				id
				collIndex
			}
			deposit
			debt
			stake
			interestRate
			interestBatch {
				id
				batchManager
				annualInterestRate
				annualManagementFee
			}
			createdAt
			updatedAt
			closedAt
			mightBeLeveraged
			lastUserActionAt
			redemptionCount
			redeemedColl
			redeemedDebt
		}
	}
`;

// Query for active troves only
export const ACTIVE_TROVES_BY_ACCOUNT = gql`
	query ActiveTrovesByAccount($borrower: String!) {
		troves(
			where: { borrower: $borrower, status: active }
			first: 1000
			orderBy: updatedAt
			orderDirection: desc
		) {
			id
			troveId
			borrower
			status
			collateral {
				id
				collIndex
			}
			deposit
			debt
			stake
			interestRate
			interestBatch {
				id
				batchManager
				annualInterestRate
				annualManagementFee
			}
			createdAt
			updatedAt
			mightBeLeveraged
		}
	}
`;
