import { readContract, simulateContract } from '@wagmi/core';
import { zeroAddress } from 'viem';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract, BRANCHES } from '#lib/web3/index.js';
import { poll } from '#lib/utils/poll.js';

// Svelte 5 runes-based prices store
class PricesStore {
	// Raw prices in 18 decimal format
	prices = $state<Record<CollateralSymbol, bigint | undefined>>({
		ETH: undefined,
		WSTETH: undefined,
		RETH: undefined
	});

	// Prices that aren't the oracle's current one: the lastGoodPrice
	// fallback, or a previous price kept when no read worked. They looked the
	// same as a fresh price.
	stale = $state<Record<CollateralSymbol, boolean>>({
		ETH: false,
		WSTETH: false,
		RETH: false
	});

	// Branches whose latest fetchPrice reported a new oracle failure. That call
	// shuts the branch down and returns (lastGoodPrice, true), but a simulation
	// can't persist the shutdown: until a transaction that accepts the flag
	// lands, the branch isn't shut down (shutdownTime is 0), its price is a
	// frozen one, and every BorrowerOperations write that fetches it reverts
	// with NewOracleFailureDetected.
	oracleFailed = $state<Record<CollateralSymbol, boolean>>({
		ETH: false,
		WSTETH: false,
		RETH: false
	});

	loading = $state(false);
	error = $state<Error | null>(null);
	// When every price was last fresh
	lastUpdated = $state<Date | null>(null);

	// Derived formatted prices (as numbers)
	formattedPrices = $derived({
		ETH: this.prices.ETH !== undefined ? Number(this.prices.ETH) / 1e18 : undefined,
		WSTETH: this.prices.WSTETH !== undefined ? Number(this.prices.WSTETH) / 1e18 : undefined,
		RETH: this.prices.RETH !== undefined ? Number(this.prices.RETH) / 1e18 : undefined
	});

	// The branches with a detected oracle failure, in branch order
	symbolsWithOracleFailure = $derived(
		BRANCHES.map((branch) => branch.symbol).filter((symbol) => this.oracleFailed[symbol])
	);

	// Check if any price is loaded
	hasAnyPrice = $derived(
		this.prices.ETH !== undefined ||
			this.prices.WSTETH !== undefined ||
			this.prices.RETH !== undefined
	);

	/**
	 * Fetch price for a specific branch by simulating PriceFeed.fetchPrice,
	 * which computes the live oracle price even on shutdown branches, where
	 * the lastGoodPrice storage slot stays frozen at its shutdown-time value.
	 * fetchPrice is state-mutating, so it must run as an eth_call simulation;
	 * the zero address lets it run without a connected wallet.
	 *
	 * Returns whether the price came from the oracle (fresh), the fallback
	 * (stale), or neither.
	 */
	async fetchPrice(branchId: BranchId): Promise<'fresh' | 'stale' | 'failed'> {
		const branch = BRANCHES[branchId];
		if (!branch) return 'failed';

		const PriceFeed = getBranchContract(branchId, 'PriceFeed');

		try {
			const { result } = await simulateContract(wagmiConfig, {
				...PriceFeed,
				functionName: 'fetchPrice',
				account: zeroAddress
			});
			// fetchPrice returns (price, newOracleFailureDetected)
			const [price, oracleFailure] = result as unknown as [bigint, boolean];

			this.prices = {
				...this.prices,
				[branch.symbol]: price
			};
			// After a failure the price is lastGoodPrice, not the oracle's
			this.oracleFailed[branch.symbol] = oracleFailure;
			this.stale[branch.symbol] = oracleFailure;
			return oracleFailure ? 'stale' : 'fresh';
		} catch (e) {
			// lastGoodPrice never reverts, but can be stale on shutdown branches
			try {
				const price = await readContract(wagmiConfig, {
					...PriceFeed,
					functionName: 'lastGoodPrice'
				});

				this.prices = {
					...this.prices,
					[branch.symbol]: price as bigint
				};
				this.stale[branch.symbol] = true;
				return 'stale';
			} catch (fallbackError) {
				console.warn(`Could not fetch price for ${branch.symbol}, keeping previous value`);
				// Don't clear the price on error, keep the old value
				this.stale[branch.symbol] = true;
				return 'failed';
			}
		}
	}

	/**
	 * Fetch all prices
	 */
	async fetchAllPrices() {
		if (typeof window === 'undefined') return;

		this.loading = true;
		this.error = null;

		try {
			// fetchPrice never rethrows (it falls back to lastGoodPrice), so it
			// reports per branch; surface a real error if any branch had
			// neither a fresh price nor a usable fallback.
			const results = await Promise.all([
				this.fetchPrice(0),
				this.fetchPrice(1),
				this.fetchPrice(2)
			]);

			this.error = results.includes('failed')
				? new Error('Failed to fetch one or more prices')
				: null;
			if (results.every((result) => result === 'fresh')) this.lastUpdated = new Date();
		} catch (e) {
			this.error = e instanceof Error ? e : new Error('Failed to fetch prices');
			console.error('Failed to fetch prices:', e);
		} finally {
			this.loading = false;
		}
	}

	/**
	 * Get price for a specific symbol
	 */
	getPrice(symbol: CollateralSymbol): number | undefined {
		return this.formattedPrices[symbol];
	}

	/** Whether the symbol's price isn't the oracle's current one */
	isStale(symbol: CollateralSymbol): boolean {
		return this.stale[symbol];
	}

	/** Whether the branch's oracle failed and it has yet to be shut down */
	hasOracleFailure(symbol: CollateralSymbol): boolean {
		return this.oracleFailed[symbol];
	}

	/**
	 * Get raw price (18 decimals) for a specific symbol
	 */
	getRawPrice(symbol: CollateralSymbol): bigint | undefined {
		return this.prices[symbol];
	}

	/**
	 * Start auto-refresh of prices
	 */
	startAutoRefresh(intervalMs = 30000): () => void {
		// Fetch immediately
		this.fetchAllPrices();

		// Set up interval, paused while the tab is hidden
		const stopPolling = poll(() => {
			this.fetchAllPrices();
		}, intervalMs);

		// Return cleanup function
		return stopPolling;
	}
}

// Export singleton instance
export const prices = new PricesStore();
