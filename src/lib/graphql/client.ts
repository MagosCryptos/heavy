import { GraphQLClient, type RequestDocument, type Variables } from 'graphql-request';
import { PUBLIC_SUBGRAPH_URL } from '$app/env/public';
import { subgraphHealth } from '#lib/stores/subgraphHealth.svelte.js';
import { FETCH_TIMEOUT_MS } from '#lib/utils/fetchJson.js';
import { readSubgraphOverride } from '#lib/web3/dataSourceOverride.js';

// There is no public keyless BOLD subgraph endpoint — the URL must be a
// keyed gateway URL supplied via PUBLIC_SUBGRAPH_URL (see .env.example), or
// a user's own on the same gateway (the Data sources modal).
// No fallback: an unconfigured subgraph fails fast and visibly instead of
// querying a dead endpoint.
const SUBGRAPH_URL = readSubgraphOverride() ?? (PUBLIC_SUBGRAPH_URL || '');

// Create GraphQL client for subgraph queries. Each request times out, or a
// hung gateway left the loading state up for good.
export const graphqlClient = new GraphQLClient(SUBGRAPH_URL, {
	fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
});

// Helper to check if subgraph is configured
export function isSubgraphConfigured(): boolean {
	return !!SUBGRAPH_URL;
}

const NOT_CONFIGURED_MESSAGE =
	'Subgraph not configured: set PUBLIC_SUBGRAPH_URL to a keyed gateway URL (see .env.example)';

// Surface the missing configuration in the health banner as soon as the
// app boots in a browser, not only after the first failed query
if (typeof window !== 'undefined' && !isSubgraphConfigured()) {
	subgraphHealth.setError(NOT_CONFIGURED_MESSAGE);
}

/**
 * Execute a GraphQL query with health tracking
 * Automatically updates subgraph health indicator on success/failure
 */
export async function graphQuery<T = unknown, V extends Variables = Variables>(
	document: RequestDocument,
	variables?: V
): Promise<T> {
	if (!isSubgraphConfigured()) {
		subgraphHealth.setError(NOT_CONFIGURED_MESSAGE);
		throw new Error(NOT_CONFIGURED_MESSAGE);
	}

	try {
		const result = await graphqlClient.request<T>(document, variables);

		// Successful query - clear any previous error
		subgraphHealth.clearError();

		return result;
	} catch (error) {
		// Set error indicator
		const message =
			error instanceof Error ? `Subgraph error: ${error.message}` : 'Subgraph error: unknown error';
		subgraphHealth.setError(message);

		// Re-throw for caller to handle
		throw error;
	}
}
