// SBOLD vault store
// Manages SBOLD position and statistics. A failed read keeps what the last
// one got and sets positionError or statsError. Nothing stands in for a
// figure that wasn't read: the rate, the TVL and the account's balances are
// null until they are.

import {
	isSboldEnabled,
	isYboldEnabled,
	sboldPositionOf,
	getSboldStats,
	calculateSboldApr,
	type SboldPosition,
	type SboldStats
} from '#lib/internals/sbold/vault.js';
import { wallet } from './wallet.svelte.js';
import { liquityStats } from '../protocol/liquityStats.svelte.js';
import { Web3Value } from '#lib/query/index.js';

const STATS = { key: ['sboldStats'], read: () => getSboldStats() };

// Svelte 5 runes-based SBOLD store
class SboldStore {
	// The connected account's position, read while a page shows it and after
	// a transaction that changes the vault or the account's share. Keyed by
	// the account (the key is the account page's too: `sboldPositionOf`), so
	// another account's is never shown as this one's, and with the vault off
	// or no account connected there is none.
	#position = new Web3Value<SboldPosition | null>({
		label: 'fetch SBOLD position',
		source: () => (isSboldEnabled() && wallet.address ? sboldPositionOf(wallet.address) : null),
		invalidatedBy: 'sbold'
	});

	// The vault's figures, which are no account's
	#stats = new Web3Value<SboldStats | null>({
		label: 'fetch SBOLD stats',
		source: () => (isSboldEnabled() ? STATS : null),
		invalidatedBy: 'sbold'
	});

	// Getters, not $deriveds: a page that reads one shows the position or the
	// vault's figures, whichever it is read from (Web3Value)

	get position(): SboldPosition | null {
		return this.#position.current;
	}

	get positionLoading(): boolean {
		return this.#position.loading;
	}

	get positionError(): Error | null {
		return this.#position.error;
	}

	get stats(): SboldStats | null {
		return this.#stats.current;
	}

	get statsLoading(): boolean {
		return this.#stats.loading;
	}

	get statsError(): Error | null {
		return this.#stats.error;
	}

	get isYboldEnabled(): boolean {
		return isYboldEnabled();
	}

	get hasPosition(): boolean {
		return this.position !== null && this.position.sboldBalance > 0n;
	}

	/**
	 * A read failed and nothing read earlier stands in for it, so the page
	 * shows why its figures are missing
	 */
	get positionUnavailable(): boolean {
		return this.positionError !== null && this.position === null;
	}

	get statsUnavailable(): boolean {
		return this.statsError !== null && this.stats === null;
	}

	/** Exchange rate (BOLD per sBOLD) */
	get sboldRate() {
		return this.stats?.sboldRate ?? null;
	}

	/** User's BOLD value in vault */
	get boldValue() {
		return this.position?.boldValue ?? null;
	}

	/** User's sBOLD balance */
	get sboldBalance() {
		return this.position?.sboldBalance ?? null;
	}

	/**
	 * The vault's APR: its pools' 1-day average APRs, weighted by the vault's
	 * split. The spot APR of a pool swings with each liquidation and deposit,
	 * and the vault earns the average of what its pools pay over days, so the
	 * spot figure read 4.28% where the 1-day average said 4.72% and the API's
	 * weekly figure 4.60%. Pages label it "1d avg".
	 */
	get apr() {
		const stats = this.stats;
		if (!stats || !liquityStats.isLoaded) {
			return null;
		}

		// Get APRs for each stability pool
		const poolAprs = [
			liquityStats.getSpApy1d('ETH'),
			liquityStats.getSpApy1d('WSTETH'),
			liquityStats.getSpApy1d('RETH')
		];

		return calculateSboldApr(poolAprs, stats.weights);
	}

	/** Total BOLD in vault */
	get totalBold() {
		return this.stats?.totalBold ?? null;
	}

	/** Read the position and the vault's figures again, without waiting: an alert's Retry */
	refresh(): void {
		this.#position.refresh();
		this.#stats.refresh();
	}
}

// Export singleton instance
export const sbold = new SboldStore();
