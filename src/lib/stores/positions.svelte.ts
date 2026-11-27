import type { Address, CollateralSymbol, EarnPosition } from '#lib/types/index.js';
import { wallet } from './wallet.svelte.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { readEarnPositions } from '#lib/internals/earn/positions.js';
import { registerAccountStore } from './accountStores.js';

const NO_POSITIONS: EarnPosition[] = [];

// Svelte 5 runes-based positions store
class PositionsStore {
	// Earn positions (Stability Pool deposits), of the account fetched last. A
	// read that lands for an account the wallet has left is not shown as the
	// new one's: the value is keyed by the account.
	#earn = new CachedResource<EarnPosition[], Address>({
		key: ['earnPositions'],
		argKey: (account) => account.toLowerCase(),
		read: (_previous, account) => readEarnPositions(account),
		label: 'fetch earn positions',
		fallbackMessage: 'Failed to fetch positions',
		// A transaction changed the account's deposits: read them again if they were read
		invalidatedBy: 'earn'
	});

	earnPositions = $derived(this.#earn.current ?? NO_POSITIONS);
	earnLoading = $derived(this.#earn.loading);
	earnError = $derived(this.#earn.error);

	/**
	 * Fetch earn positions for connected wallet
	 */
	async fetchEarnPositions() {
		const address = wallet.address;
		if (!address) {
			this.#earn.clear();
			return;
		}

		await this.#earn.fetch(address);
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
		this.#earn.clear();
	}
}

// Export singleton instance
export const positions = new PositionsStore();
registerAccountStore(positions, () => positions.clear());
