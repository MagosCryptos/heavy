import { subgraphQuery } from '../query.js';

// Query to get all initiatives and total voting power.
// NOTE: deliberately does NOT select `registered` — this query is shared
// with the allocate-flow's reset-candidate building (readInitiativeCandidates),
// which must keep working against subgraph deployments that predate the
// field, and must keep receiving unregistered initiatives.
export const GOVERNANCE_GLOBAL_DATA = subgraphQuery(
	'GovernanceGlobalData',
	'',
	`
		governanceInitiatives {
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

// Display-layer query for initiative registration flags (initiatives can be
// unregistered via governance; unregistered ones are hidden unless the user
// has votes on them). Kept separate from GOVERNANCE_GLOBAL_DATA so a
// subgraph without the field only degrades this query.
export const GOVERNANCE_INITIATIVES_REGISTERED = subgraphQuery(
	'GovernanceInitiativesRegistered',
	'',
	`
		governanceInitiatives {
			id
			registered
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
export interface GovernanceInitiativesRegisteredResponse {
	governanceInitiatives: Array<{ id: string; registered: boolean }>;
}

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
