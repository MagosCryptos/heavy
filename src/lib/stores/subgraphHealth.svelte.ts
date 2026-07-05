// Subgraph health indicator store
// Tracks subgraph availability and provides fallback indicators.
// Consumers read `isDown` / `errorMessage` / `hasError()` reactively via runes.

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
