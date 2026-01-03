import { gql } from 'graphql-request';

// Query to get all registered initiatives and total voting power
export const GOVERNANCE_GLOBAL_DATA = gql`
	query GovernanceGlobalData {
		governanceInitiatives {
			id
		}
		governanceVotingPower(id: "total") {
			allocatedLQTY
			allocatedOffset
			unallocatedLQTY
			unallocatedOffset
		}
	}
`;

// Query to get a user's allocation history
export const USER_ALLOCATION_HISTORY = gql`
	query UserAllocationHistory($user: String!) {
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
	}
`;

// Query to get total allocation history for an initiative
export const TOTAL_ALLOCATION_HISTORY = gql`
	query TotalAllocationHistory($initiative: String!) {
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
	}
`;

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

export interface UserAllocationHistoryResponse {
	governanceAllocations: Array<{
		epoch: number;
		initiative: { id: string };
		voteLQTY: string;
		vetoLQTY: string;
		voteOffset: string;
		vetoOffset: string;
	}>;
}

export interface TotalAllocationHistoryResponse {
	governanceAllocations: Array<{
		epoch: number;
		voteLQTY: string;
		vetoLQTY: string;
		voteOffset: string;
		vetoOffset: string;
	}>;
}
