import { subgraphQuery } from '../query.js';

// Query to fetch interest batches by their IDs
export const INTEREST_BATCHES = subgraphQuery(
	'InterestBatches',
	'$ids: [ID!]!',
	`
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
`
);
