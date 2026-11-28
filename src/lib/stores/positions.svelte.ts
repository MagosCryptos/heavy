import type { Address, CollateralSymbol, EarnPosition } from '#lib/types/index.js';
import { wallet } from './wallet.svelte.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { readEarnPositions } from '#lib/internals/earn/positions.js';
import { registerAccountStore } from './accountStores.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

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
	// Reading deposits with nothing to show yet, neither deposits nor a
	// failure: a watched poll is not loading (the dashboard swaps its cards
	// for a spinner), and a failure stays on screen while it is read again
	earnLoading = $derived(
		this.#earn.loading && this.#earn.current === null && this.#earn.lastFailure === null
	);
	earnError = $derived(this.#earn.lastFailure);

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
	 * Read the deposits again once a block while a pool's page shows them: a
	 * liquidation against the pool, someone else's transaction, takes part of
	 * each deposit and adds to its gains, and stayed off screen until the page
	 * was left. Polls the account the last fetch named, and nothing before one
	 * has. Returns the stop.
	 */
	watchEarnPositions(): () => void {
		return this.#earn.start(BLOCK_TIME_MS);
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
