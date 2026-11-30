// Whether the subgraph is down, behind its banner. The graphql client reports
// each query's outcome (graphql/status.ts); this mirrors it, so the data
// layer doesn't import a store.

import { subscribeSubgraphStatus } from '#lib/internals/graphql/status.js';

class SubgraphHealthStore {
	/** The last query failed, or no subgraph is configured */
	isDown = $state(false);
}

export const subgraphHealth = new SubgraphHealthStore();

subscribeSubgraphStatus((down) => {
	subgraphHealth.isDown = down;
});
