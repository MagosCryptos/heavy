import type { CollateralSymbol, EarnPosition } from '#lib/types/index.js';
import { wallet } from './wallet.svelte.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { readEarnPositions } from '#lib/earn/positions.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/invalidation.js';

// Svelte 5 runes-based positions store
class PositionsStore {
	// Earn positions (Stability Pool deposits)
	earnPositions = $state<EarnPosition[]>([]);
	earnLoading = $state(false);
	earnError = $state<Error | null>(null);

	// Latest-wins guard so a slow fetch for a previous account can't overwrite
	// a newer one on a wallet switch.
	#guard = createSequenceGuard();

	// Derived state
	hasAnyEarnPosition = $derived(this.earnPositions.some((p) => p.deposit > 0n));

	totalEarnDeposits = $derived(this.earnPositions.reduce((sum, p) => sum + p.deposit, 0n));

	/**
	 * Fetch earn positions for connected wallet
	 */
	async fetchEarnPositions() {
		const address = wallet.address;
		if (!address) {
			this.#guard.invalidate();
			this.earnPositions = [];
			return;
		}

		const token = this.#guard.next();
		this.earnLoading = true;
		this.earnError = null;

		try {
			const positions = await readEarnPositions(address);

			if (!this.#guard.isCurrent(token)) return;
			this.earnPositions = positions;
		} catch (e) {
			if (!this.#guard.isCurrent(token)) return;
			this.earnError = e instanceof Error ? e : new Error('Failed to fetch positions');
			console.error('Failed to fetch earn positions:', e);
		} finally {
			if (this.#guard.isCurrent(token)) this.earnLoading = false;
		}
	}

	/**
	 * Get earn position for a specific symbol
	 */
	getEarnPosition(symbol: CollateralSymbol): EarnPosition | undefined {
		return this.earnPositions.find((p) => p.symbol === symbol);
	}

	/**
	 * Clear all positions (e.g., on disconnect)
	 */
	clear() {
		// The cancelled fetch's finally no longer resets the flag
		this.#guard.invalidate();
		this.earnPositions = [];
		this.earnLoading = false;
		this.earnError = null;
	}
}

// Export singleton instance
export const positions = new PositionsStore();
registerAccountStore(positions, () => positions.clear());

// A transaction changed the account's deposits: read them again if they were read
onInvalidate('earn', () =>
	positions.earnPositions.length > 0 ? positions.fetchEarnPositions() : undefined
);
