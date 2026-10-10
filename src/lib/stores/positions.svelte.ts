import { readContracts } from '@wagmi/core';
import type { Address, BranchId, CollateralSymbol, EarnPosition } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, BRANCHES } from '#lib/web3/index.js';
import { wallet } from './wallet.svelte';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { requireResults } from '#lib/web3/results.js';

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
			const positions = await Promise.all(
				BRANCHES.map(async (branch) => {
					const SP = getBranchContract(branch.id as BranchId, 'StabilityPool');

					// A failed read throws, rather than showing a zero deposit or
					// gain, and a zero initialValue picked claimAllCollGains
					// for a deposit that still has one
					const [deposit, collGain, yieldGain, stashedColl, initialDeposit] = requireResults(
						await readContracts(wagmiConfig, {
							contracts: [
								{
									...SP,
									functionName: 'getCompoundedBoldDeposit',
									args: [address]
								},
								{
									...SP,
									functionName: 'getDepositorCollGain',
									args: [address]
								},
								{
									...SP,
									functionName: 'getDepositorYieldGainWithPending',
									args: [address]
								},
								{
									...SP,
									functionName: 'stashedColl',
									args: [address]
								},
								{
									...SP,
									functionName: 'deposits',
									args: [address]
								}
							],
							allowFailure: true
						}),
						`${branch.symbol} stability pool deposit`
					);

					return {
						branchId: branch.id as BranchId,
						symbol: branch.symbol,
						deposit,
						// Recorded initialValue — see EarnPosition.initialDeposit
						initialDeposit,
						// Claimable collateral = pending gain + previously stashed.
						// Compounding (withdrawFromSP(0, false)) moves the pending
						// gain into stashedColl — without it, claimable would
						// wrongly show 0 after a compound.
						collGain: collGain + stashedColl,
						yieldGain
					};
				})
			);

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
