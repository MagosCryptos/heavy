import { gql } from 'graphql-request';

// Query to fetch interest batches by their IDs
export const INTEREST_BATCHES = gql`
	query InterestBatches($ids: [ID!]!) {
		interestBatches(where: { id_in: $ids }) {
			id
			collateral {
				collIndex
			}
			batchManager
			debt
			coll
			annualInterestRate
			annualManagementFee
		}
	}
`;
