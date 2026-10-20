// Subgraph health indicator store
// Tracks subgraph availability and provides fallback indicators.
// Consumers read `isDown` / `errorMessage` / `hasError()` reactively via runes.
// The graphql client reports each query's outcome (graphql/status.ts); this
// mirrors it, so the data layer doesn't import a store.

import { subscribeSubgraphStatus } from '#lib/internals/graphql/status.js';

class SubgraphHealthStore {
	// Current error message (null = healthy)
	errorMessage = $state<string | null>(null);

	// Derived: is subgraph down?
	isDown = $derived(this.errorMessage !== null);

	/**
	 * Set an error state
	 */
	setError(message: string): void {
		this.errorMessage = message;
	}

	/**
	 * Clear error state (subgraph is healthy)
	 */
	clearError(): void {
		this.errorMessage = null;
	}

	/**
	 * Check if there's an error
	 */
	hasError(): boolean {
		return this.errorMessage !== null;
	}
}

export const subgraphHealth = new SubgraphHealthStore();

subscribeSubgraphStatus((error) => {
	if (error === null) subgraphHealth.clearError();
	else subgraphHealth.setError(error);
});
