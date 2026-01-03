import { GraphQLClient, type RequestDocument, type Variables } from 'graphql-request';
import { PUBLIC_SUBGRAPH_URL } from '$env/static/public';
import { subgraphHealth } from '$lib/stores/subgraphHealth.svelte';

const SUBGRAPH_URL =
	PUBLIC_SUBGRAPH_URL || 'https://api.studio.thegraph.com/query/42403/bold/version/latest';

// Create GraphQL client for subgraph queries
export const graphqlClient = new GraphQLClient(SUBGRAPH_URL);

// Helper to check if subgraph is configured
export function isSubgraphConfigured(): boolean {
	return !!PUBLIC_SUBGRAPH_URL;
}

/**
 * Execute a GraphQL query with health tracking
 * Automatically updates subgraph health indicator on success/failure
 */
export async function graphQuery<T = unknown, V extends Variables = Variables>(
	document: RequestDocument,
	variables?: V
): Promise<T> {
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
