import { GraphQLClient, type RequestDocument, type Variables } from 'graphql-request';
import { PUBLIC_SUBGRAPH_URL } from '$app/env/public';
import { subgraphHealth } from '#lib/stores/subgraphHealth.svelte.js';
import { FETCH_TIMEOUT_MS } from '#lib/utils/fetchJson.js';

// There is no public keyless BOLD subgraph endpoint — the URL must be a
// keyed gateway URL supplied via PUBLIC_SUBGRAPH_URL (see .env.example).
// No fallback: an unconfigured subgraph fails fast and visibly instead of
// querying a dead endpoint.
const SUBGRAPH_URL = PUBLIC_SUBGRAPH_URL || '';

// Create GraphQL client for subgraph queries. Each request times out, or a
// hung gateway left the loading state up for good.
export const graphqlClient = new GraphQLClient(SUBGRAPH_URL, {
	fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
});

// Helper to check if subgraph is configured
export function isSubgraphConfigured(): boolean {
	return !!PUBLIC_SUBGRAPH_URL;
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

/**
 * Get the indexed block number from subgraph
 */
export async function getIndexedBlockNumber(): Promise<bigint> {
	const query = `
		query {
			_meta {
				block {
					number
				}
			}
		}
	`;

	const result = await graphQuery<{ _meta: { block: { number: number } } }>(query);
	return BigInt(result._meta.block.number);
}

/**
 * Wait for subgraph to index a specific block number
 * Uses exponential backoff: 1s, 2s, 4s, 8s, 16s, 16s...
 */
export async function verifyBlockNumberIndexation(
	blockNumber: bigint,
	maxAttempts = 30
): Promise<void> {
	// Without a configured subgraph there is nothing to wait for — don't
	// burn tens of seconds of backoff on every transaction
	if (!isSubgraphConfigured()) {
		return;
	}

	for (let i = 0; i < maxAttempts; i++) {
		try {
			const indexedBlockNumber = await getIndexedBlockNumber();
			if (indexedBlockNumber >= blockNumber) {
				return;
			}

			console.log(
				`Waiting for subgraph to catch up... (${blockNumber - indexedBlockNumber} blocks behind)`
			);
		} catch {
			// If subgraph is down, don't wait indefinitely
			if (i > 5) {
				console.warn('Subgraph appears to be down, skipping indexation wait');
				return;
			}
		}

		// Exponential backoff: 1s, 2s, 4s, 8s, 16s, then cap at 16s
		const delay = Math.min(2 ** i, 16) * 1000;
		await new Promise((resolve) => setTimeout(resolve, delay));
	}

	console.warn('Subgraph indexation wait timed out');
}
