import { subgraphQuery } from '../query.js';

// Every initiative, registered or not (a vote's reset list must cover the
// unregistered ones too), and all staked LQTY
export const GOVERNANCE_GLOBAL_DATA = subgraphQuery(
	'GovernanceGlobalData',
	'',
	`
		governanceInitiatives(first: 1000) {
			id
		}
		governanceVotingPower(id: "total") {
			allocatedLQTY
			allocatedOffset
			unallocatedLQTY
			unallocatedOffset
		}
`
);

// Query to get a user's allocation history
export const USER_ALLOCATION_HISTORY = subgraphQuery(
	'UserAllocationHistory',
	'$user: String!',
	`
		governanceAllocations(
			where: { user: $user }
			orderBy: epoch
			orderDirection: desc
			first: 1000
		) {
			epoch
			initiative {
				id
			}
			voteLQTY
			vetoLQTY
			voteOffset
			vetoOffset
		}
`
);

// Query to get total allocation history for an initiative
export const TOTAL_ALLOCATION_HISTORY = subgraphQuery(
	'TotalAllocationHistory',
	'$initiative: String!',
	`
		governanceAllocations(
			where: { initiative: $initiative, user: null }
			orderBy: epoch
			orderDirection: desc
			first: 1000
		) {
			epoch
			voteLQTY
			vetoLQTY
			voteOffset
			vetoOffset
		}
`
);

// Response types
export interface GovernanceGlobalDataResponse {
	governanceInitiatives: Array<{ id: string }>;
	governanceVotingPower: {
		allocatedLQTY: string;
		allocatedOffset: string;
		unallocatedLQTY: string;
		unallocatedOffset: string;
	} | null;
}

// The subgraph answers a BigInt, an epoch too, as text
export interface UserAllocationHistoryResponse {
	governanceAllocations: Array<{
		epoch: string;
		initiative: { id: string };
		voteLQTY: string;
		vetoLQTY: string;
		voteOffset: string;
		vetoOffset: string;
	}>;
}

export interface TotalAllocationHistoryResponse {
	governanceAllocations: Array<{
		epoch: string;
		voteLQTY: string;
		vetoLQTY: string;
		voteOffset: string;
		vetoOffset: string;
	}>;
}
