// SBOLD vault store
// Manages SBOLD position and statistics. A failed read keeps what the last
// one got and sets positionError or statsError. Nothing stands in for a
// figure that wasn't read: the rate, the TVL and the account's balances are
// null until they are.

import {
	isSboldEnabled,
	isYboldEnabled,
	getSboldPosition,
	getSboldStats,
	calculateSboldApr,
	type SboldPosition,
	type SboldStats
} from '#lib/internals/sbold/vault.js';
import type { Address } from '#lib/types/index.js';
import { wallet } from './wallet.svelte.js';
import { liquityStats } from './liquityStats.svelte.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/reactive/invalidation.js';

// Svelte 5 runes-based SBOLD store
class SboldStore {
	// Position state, of the account fetched last: keyed by the account, so a
	// slow read for a previous one can't land over a newer one's on a wallet
	// switch. A failed read leaves the last position, which is this account's
	// since an account change clears it (clearPosition).
	#position = new CachedResource<SboldPosition | null, Address>({
		key: ['sboldPosition'],
		argKey: (account) => account.toLowerCase(),
		read: (_previous, account) => getSboldPosition(account),
		label: 'fetch SBOLD position',
		fallbackMessage: 'Failed to fetch SBOLD position'
	});
	position = $derived(this.#position.current);
	positionLoading = $derived(this.#position.loading);
	positionError = $derived(this.#position.error);

	// The vault's figures, which are no account's
	#stats = new CachedResource<SboldStats | null>({
		key: ['sboldStats'],
		read: () => getSboldStats(),
		label: 'fetch SBOLD stats',
		fallbackMessage: 'Failed to fetch SBOLD stats'
	});
	stats = $derived(this.#stats.current);
	statsLoading = $derived(this.#stats.loading);
	statsError = $derived(this.#stats.error);

	// Derived state
	isYboldEnabled = $derived(isYboldEnabled());

	hasPosition = $derived(this.position !== null && this.position.sboldBalance > 0n);

	// A read failed and nothing read earlier stands in for it, so the page
	// shows why its figures are missing
	positionUnavailable = $derived(this.positionError !== null && this.position === null);
	statsUnavailable = $derived(this.statsError !== null && this.stats === null);

	// Exchange rate (BOLD per sBOLD)
	sboldRate = $derived(this.stats?.sboldRate ?? null);

	// User's BOLD value in vault
	boldValue = $derived(this.position?.boldValue ?? null);

	// User's sBOLD balance
	sboldBalance = $derived(this.position?.sboldBalance ?? null);

	// The vault's APR: its pools' 1-day average APRs, weighted by the vault's
	// split. The spot APR of a pool swings with each liquidation and deposit,
	// and the vault earns the average of what its pools pay over days, so the
	// spot figure read 4.28% where the 1-day average said 4.72% and the API's
	// weekly figure 4.60%. Pages label it "1d avg".
	apr = $derived.by(() => {
		if (!this.stats || !liquityStats.isLoaded) {
			return null;
		}

		// Get APRs for each stability pool
		const poolAprs = [
			liquityStats.getSpApy1d('ETH'),
			liquityStats.getSpApy1d('WSTETH'),
			liquityStats.getSpApy1d('RETH')
		];

		return calculateSboldApr(poolAprs, this.stats.weights);
	});

	// Total BOLD in vault
	totalBold = $derived(this.stats?.totalBold ?? null);

	/**
	 * Fetch user's SBOLD position
	 */
	async fetchPosition() {
		const address = wallet.address;
		if (!isSboldEnabled() || !address) {
			this.#position.clear();
			return;
		}

		await this.#position.fetch(address);
	}

	/**
	 * Drop the account's position, on an account change
	 */
	clearPosition() {
		this.#position.clear();
	}

	/**
	 * Fetch SBOLD vault statistics
	 */
	async fetchStats() {
		if (!isSboldEnabled()) {
			this.#stats.clear();
			return;
		}

		// A failed read leaves the last stats
		await this.#stats.fetch();
	}

	/**
	 * Fetch all SBOLD data
	 */
	async fetchAll() {
		await Promise.all([this.fetchPosition(), this.fetchStats()]);
	}
}

// Export singleton instance
export const sbold = new SboldStore();
registerAccountStore(sbold, () => sbold.clearPosition());

// A transaction changed the vault or the account's share of it: read them again if they were read
onInvalidate('sbold', () =>
	sbold.position !== null || sbold.stats !== null ? sbold.fetchAll() : undefined
);
