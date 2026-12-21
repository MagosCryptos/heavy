import { GraphQLClient, type Variables } from 'graphql-request';
import { PUBLIC_SUBGRAPH_URL } from '$app/env/public';
import { NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';
import { readSubgraphOverride } from '#lib/internals/web3/dataSourceOverride.js';
import { sharedRequest } from '#lib/web3state/index.js';
import type { SubgraphQuery } from './query.js';
import { reportSubgraphDown, reportSubgraphOk } from './status.js';

// There is no public keyless BOLD subgraph endpoint — the URL must be a
// keyed gateway URL supplied via PUBLIC_SUBGRAPH_URL (see .env.example), or
// a user's own on the same gateway (the Data sources modal).
// No fallback: an unconfigured subgraph fails fast and visibly instead of
// querying a dead endpoint.
const SUBGRAPH_URL = readSubgraphOverride() ?? (PUBLIC_SUBGRAPH_URL || '');

// Create GraphQL client for subgraph queries. Each request times out, or a
// hung gateway left the loading state up for good.
const graphqlClient = new GraphQLClient(SUBGRAPH_URL, {
	fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) })
});

// Helper to check if subgraph is configured
export function isSubgraphConfigured(): boolean {
	return !!SUBGRAPH_URL;
}

const NOT_CONFIGURED_MESSAGE =
	'Subgraph not configured: set PUBLIC_SUBGRAPH_URL to a keyed gateway URL (see .env.example)';

// Surface the missing configuration in the health banner as soon as the
// app boots, not only after the first failed query
if (!isSubgraphConfigured()) {
	reportSubgraphDown();
}

// What the gateway says of a query whose floor no indexer has reached ("bad
// indexers: {0x…: Unavailable(missing block: N, latest: M), …}"), and what a
// graph-node asked directly says ("… has only indexed up to block number M")
const BEHIND = /missing block|only indexed up to block/i;

/** Whether `error` is the subgraph saying it has not reached the block a query named */
export function subgraphBehind(error: unknown): boolean {
	return error instanceof Error && BEHIND.test(error.message);
}

/**
 * Sends `query` to the subgraph, and reports whether it is up.
 *
 * The query and its variables are the request: two readers that ask the same
 * within the block (the loans state object and the account page, for one
 * borrower) are answered by one. It names the block the app's last
 * transaction was mined in, or that one it did not see mined was found to
 * have landed by (the layer's floor, 0 with neither), so an answer from
 * before that transaction is refused; an indexer that has not reached
 * the block is asked again by the layer for up to a block's time, which is
 * no outage: the subgraph is reported down only when it still has not by then.
 */
export function graphQuery<T = unknown>(query: SubgraphQuery, variables?: Variables): Promise<T> {
	return sharedRequest(
		['subgraph', query, variables ?? {}],
		({ floor }) => send<T>(query, { ...variables, floor: Number(floor?.number ?? 0n) }),
		subgraphBehind
	).catch((error: unknown) => {
		if (subgraphBehind(error)) reportSubgraphDown();
		throw error;
	});
}

async function send<T>(query: SubgraphQuery, variables: Variables): Promise<T> {
	if (!isSubgraphConfigured()) {
		reportSubgraphDown();
		throw new Error(NOT_CONFIGURED_MESSAGE);
	}

	try {
		const result = await graphqlClient.request<T>(query, variables);

		// Successful query - clear any previous error
		reportSubgraphOk();

		return result;
	} catch (error) {
		if (!subgraphBehind(error)) reportSubgraphDown();

		// Re-throw for caller to handle
		throw error;
	}
}
