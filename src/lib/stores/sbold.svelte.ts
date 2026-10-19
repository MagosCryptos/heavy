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
	YBOLD_URL,
	type SboldPosition,
	type SboldStats
} from '#lib/sbold/index.js';
import { wallet } from './wallet.svelte.js';
import { liquityStats } from './liquityStats.svelte.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/invalidation.js';

// Svelte 5 runes-based SBOLD store
class SboldStore {
	// Position state
	position = $state<SboldPosition | null>(null);
	positionLoading = $state(false);
	positionError = $state<Error | null>(null);

	// Latest-wins guard so a slow position fetch for a previous account can't
	// overwrite a newer one on a wallet switch.
	#positionGuard = createSequenceGuard();

	// Stats state
	stats = $state<SboldStats | null>(null);
	statsLoading = $state(false);
	statsError = $state<Error | null>(null);

	// Derived state
	isEnabled = $derived(isSboldEnabled());
	isYboldEnabled = $derived(isYboldEnabled());
	yboldUrl = YBOLD_URL;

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
		if (!isSboldEnabled()) {
			this.position = null;
			return;
		}

		const address = wallet.address;
		if (!address) {
			this.#positionGuard.invalidate();
			this.position = null;
			return;
		}

		const token = this.#positionGuard.next();
		this.positionLoading = true;
		this.positionError = null;

		try {
			const position = await getSboldPosition(address);
			if (!this.#positionGuard.isCurrent(token)) return;
			this.position = position;
		} catch (e) {
			if (!this.#positionGuard.isCurrent(token)) return;
			// The last position stays: it is this account's, since an account
			// change clears it (clearPosition)
			this.positionError = e instanceof Error ? e : new Error('Failed to fetch SBOLD position');
			console.error('Failed to fetch SBOLD position:', e);
		} finally {
			if (this.#positionGuard.isCurrent(token)) this.positionLoading = false;
		}
	}

	/**
	 * Drop the account's position, on an account change
	 */
	clearPosition() {
		this.#positionGuard.invalidate();
		this.position = null;
		this.positionLoading = false;
		this.positionError = null;
	}

	/**
	 * Fetch SBOLD vault statistics
	 */
	async fetchStats() {
		if (!isSboldEnabled()) {
			this.stats = null;
			return;
		}

		this.statsLoading = true;
		this.statsError = null;

		try {
			this.stats = await getSboldStats();
		} catch (e) {
			// The last stats stay
			this.statsError = e instanceof Error ? e : new Error('Failed to fetch SBOLD stats');
			console.error('Failed to fetch SBOLD stats:', e);
		} finally {
			this.statsLoading = false;
		}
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
