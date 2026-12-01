import { GraphQLClient, type RequestDocument, type Variables } from 'graphql-request';
import { PUBLIC_SUBGRAPH_URL } from '$app/env/public';
import { NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';
import { readSubgraphOverride } from '#lib/internals/web3/dataSourceOverride.js';
import { sharedRequest } from '#lib/web3state/index.js';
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

/**
 * Execute a GraphQL query with health tracking
 * Automatically updates subgraph health indicator on success/failure
 */
export function graphQuery<T = unknown, V extends Variables = Variables>(
	document: RequestDocument,
	variables?: V
): Promise<T> {
	// The query and its variables are the request: two readers that ask the
	// same within the block (the loans state object and the account page, for one
	// borrower) are answered by one query
	// A query written as text is its text; a parsed one, the text it was parsed from
	const query =
		typeof document === 'object' && 'loc' in document
			? document.loc?.source.body
			: String(document);
	return sharedRequest(['subgraph', query, variables ?? {}], () => send<T, V>(document, variables));
}

async function send<T, V extends Variables>(document: RequestDocument, variables?: V): Promise<T> {
	if (!isSubgraphConfigured()) {
		reportSubgraphDown();
		throw new Error(NOT_CONFIGURED_MESSAGE);
	}

	try {
		const result = await graphqlClient.request<T>(document, variables);

		// Successful query - clear any previous error
		reportSubgraphOk();

		return result;
	} catch (error) {
		reportSubgraphDown();

		// Re-throw for caller to handle
		throw error;
	}
}
