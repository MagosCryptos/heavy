// Subgraph health indicator store
// Tracks subgraph availability and provides fallback indicators

type Listener = (error: string | null) => void;

class SubgraphHealthStore {
	// Current error message (null = healthy)
	errorMessage = $state<string | null>(null);

	// Listeners for state changes
	private listeners: Set<Listener> = new Set();

	// Derived: is subgraph down?
	isDown = $derived(this.errorMessage !== null);

	/**
	 * Set an error state
	 */
	setError(message: string): void {
		this.errorMessage = message;
		this.notifyListeners();
	}

	/**
	 * Clear error state (subgraph is healthy)
	 */
	clearError(): void {
		if (this.errorMessage !== null) {
			this.errorMessage = null;
			this.notifyListeners();
		}
	}

	/**
	 * Check if there's an error
	 */
	hasError(): boolean {
		return this.errorMessage !== null;
	}

	/**
	 * Subscribe to state changes
	 */
	subscribe(listener: Listener): () => void {
		this.listeners.add(listener);
		// Immediately call with current state
		listener(this.errorMessage);

		// Return unsubscribe function
		return () => {
			this.listeners.delete(listener);
		};
	}

	/**
	 * Notify all listeners of state change
	 */
	private notifyListeners(): void {
		for (const listener of this.listeners) {
			listener(this.errorMessage);
		}
	}
}

export const subgraphHealth = new SubgraphHealthStore();
