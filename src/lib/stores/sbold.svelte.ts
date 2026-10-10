// SBOLD vault store
// Manages SBOLD position and statistics

import type { Address } from '#lib/types/index.js';
import {
	isSboldEnabled,
	isYboldEnabled,
	getSboldPosition,
	getSboldStats,
	getSboldRate,
	previewSboldDeposit,
	previewSboldRedeem,
	calculateSboldApr,
	YBOLD_URL,
	type SboldPosition,
	type SboldStats,
	type SboldDepositPreview,
	type SboldRedeemPreview
} from '#lib/sbold/index.js';
import { wallet } from './wallet.svelte';
import { liquityStats } from './liquityStats.svelte';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';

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

	// Exchange rate
	sboldRate = $derived(this.stats?.sboldRate ?? 1);

	// User's BOLD value in vault
	boldValue = $derived(this.position?.boldValue ?? 0n);

	// User's sBOLD balance
	sboldBalance = $derived(this.position?.sboldBalance ?? 0n);

	// Calculate weighted APR from stability pool APRs
	apr = $derived.by(() => {
		if (!this.stats || !liquityStats.isLoaded) {
			return 0;
		}

		// Get APRs for each stability pool
		const poolAprs = [
			liquityStats.getSpApy('ETH'),
			liquityStats.getSpApy('WSTETH'),
			liquityStats.getSpApy('RETH')
		];

		return calculateSboldApr(poolAprs, this.stats.weights);
	});

	// Total BOLD in vault
	totalBold = $derived(this.stats?.totalBold ?? 0n);

	// Total sBOLD supply
	totalSupply = $derived(this.stats?.totalSupply ?? 0n);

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

	/**
	 * Preview deposit (BOLD → sBOLD)
	 */
	async previewDeposit(boldAmount: bigint): Promise<SboldDepositPreview | null> {
		if (!isSboldEnabled() || boldAmount === 0n) {
			return null;
		}
		return previewSboldDeposit(boldAmount);
	}

	/**
	 * Preview redeem (sBOLD → BOLD)
	 */
	async previewRedeem(sboldAmount: bigint): Promise<SboldRedeemPreview | null> {
		if (!isSboldEnabled() || sboldAmount === 0n) {
			return null;
		}
		return previewSboldRedeem(sboldAmount);
	}

	/**
	 * Format sBOLD balance for display
	 */
	formatSbold(amount: bigint, decimals = 4): string {
		const value = Number(amount) / 1e18;
		return value.toLocaleString(undefined, {
			minimumFractionDigits: decimals,
			maximumFractionDigits: decimals
		});
	}

	/**
	 * Format BOLD value for display
	 */
	formatBold(amount: bigint, decimals = 2): string {
		const value = Number(amount) / 1e18;
		return value.toLocaleString(undefined, {
			minimumFractionDigits: decimals,
			maximumFractionDigits: decimals
		});
	}

	/**
	 * Get formatted position summary
	 */
	get positionSummary() {
		if (!this.hasPosition || !this.position) {
			return null;
		}
		return {
			sboldBalance: this.formatSbold(this.position.sboldBalance),
			boldValue: this.formatBold(this.position.boldValue),
			rate: this.sboldRate.toFixed(4)
		};
	}
}

// Export singleton instance
export const sbold = new SboldStore();
