import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContract, simulateContract } from '@wagmi/core';
import { zeroAddress } from 'viem';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { Web3Query } from '#lib/query/index.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/** What one branch's last price read found */
interface PriceReading {
	/** In 18 decimals; kept from the reading before when this one found none */
	price: bigint | undefined;
	/** Whether it came from the oracle (fresh), the fallback (stale), or neither */
	status: 'fresh' | 'stale' | 'failed';
	/** This read reported a new oracle failure (until one reports none) */
	oracleFailed: boolean;
	/** When the price was last the oracle's current one (ms) */
	freshAt: number | null;
}

/**
 * Read a branch's price by simulating PriceFeed.fetchPrice, which computes
 * the live oracle price even on shutdown branches, where the lastGoodPrice
 * storage slot stays frozen at its shutdown-time value. fetchPrice is
 * state-mutating, so it must run as an eth_call simulation; the zero address
 * lets it run without a connected wallet.
 *
 * Never throws: it falls back to lastGoodPrice, then to the reading before.
 */
async function readPrice(branchId: BranchId, previous: PriceReading | null): Promise<PriceReading> {
	const symbol = BRANCHES[branchId]!.symbol;
	const PriceFeed = getBranchContract(branchId, 'PriceFeed');

	try {
		const { result } = await simulateContract(wagmiConfig, {
			...PriceFeed,
			functionName: 'fetchPrice',
			account: zeroAddress
		});
		// fetchPrice returns (price, newOracleFailureDetected)
		const [price, oracleFailure] = result as unknown as [bigint, boolean];

		// After a failure the price is lastGoodPrice, not the oracle's
		return {
			price,
			status: oracleFailure ? 'stale' : 'fresh',
			oracleFailed: oracleFailure,
			freshAt: oracleFailure ? (previous?.freshAt ?? null) : Date.now()
		};
	} catch (e) {
		// lastGoodPrice never reverts, but can be stale on shutdown branches
		try {
			const price = await readContract(wagmiConfig, {
				...PriceFeed,
				functionName: 'lastGoodPrice'
			});

			return {
				price: price as bigint,
				status: 'stale',
				oracleFailed: previous?.oracleFailed ?? false,
				freshAt: previous?.freshAt ?? null
			};
		} catch (fallbackError) {
			console.warn(`Could not fetch price for ${symbol}, keeping previous value`);
			// Don't clear the price on error, keep the old value
			return {
				price: previous?.price,
				status: 'failed',
				oracleFailed: previous?.oracleFailed ?? false,
				freshAt: previous?.freshAt ?? null
			};
		}
	}
}

// Svelte 5 runes-based prices store
class PricesStore {
	// One read per branch: each lands as it does, and a branch whose read
	// found nothing keeps its last price
	#readings = BRANCHES.map(
		(branch) =>
			new Web3Query<PriceReading>({
				key: ['price', branch.id],
				read: (previous) => readPrice(branch.id, previous),
				label: `fetch ${branch.symbol} price`
			})
	);

	#bySymbol<T>(pick: (reading: PriceReading | null) => T): Record<CollateralSymbol, T> {
		return Object.fromEntries(
			BRANCHES.map((branch, i) => [branch.symbol, pick(this.#readings[i]!.current)])
		) as Record<CollateralSymbol, T>;
	}

	// Raw prices in 18 decimal format
	prices = $derived(this.#bySymbol((reading) => reading?.price));

	// Prices that aren't the oracle's current one: the lastGoodPrice
	// fallback, or a previous price kept when no read worked. They looked the
	// same as a fresh price.
	stale = $derived(this.#bySymbol((reading) => reading !== null && reading.status !== 'fresh'));

	// Branches whose latest fetchPrice reported a new oracle failure. That call
	// shuts the branch down and returns (lastGoodPrice, true), but a simulation
	// can't persist the shutdown: until a transaction that accepts the flag
	// lands, the branch isn't shut down (shutdownTime is 0), its price is a
	// frozen one, and every BorrowerOperations write that fetches it reverts
	// with NewOracleFailureDetected.
	oracleFailed = $derived(this.#bySymbol((reading) => reading?.oracleFailed ?? false));

	loading = $derived(this.#readings.some((reading) => reading.loading));

	// A branch with neither a fresh price nor a usable fallback
	error = $derived(
		this.#readings.some((reading) => reading.current?.status === 'failed')
			? new Error('Failed to fetch one or more prices')
			: null
	);

	// When every price was last fresh
	lastUpdated = $derived.by(() => {
		const times = this.#readings.map((reading) => reading.current?.freshAt ?? null);
		return times.every((time) => time !== null) ? new Date(Math.min(...(times as number[]))) : null;
	});

	// Derived formatted prices (as numbers)
	formattedPrices = $derived(
		this.#bySymbol((reading) =>
			reading?.price !== undefined ? Number(reading.price) / 1e18 : undefined
		)
	);

	// The branches with a detected oracle failure, in branch order
	symbolsWithOracleFailure = $derived(
		BRANCHES.map((branch) => branch.symbol).filter((symbol) => this.oracleFailed[symbol])
	);

	/**
	 * Each branch's price as held, reading those not read yet (a read in
	 * progress is joined), for a read that needs them: the safety status. A
	 * price that couldn't be read at all is undefined.
	 */
	async loadedPrices(): Promise<Record<CollateralSymbol, bigint | undefined>> {
		const readings = await Promise.all(this.#readings.map((reading) => reading.loadedValue()));
		return Object.fromEntries(
			BRANCHES.map((branch, i) => [branch.symbol, readings[i]?.price])
		) as Record<CollateralSymbol, bigint | undefined>;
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

	/**
	 * Get raw price (18 decimals) for a specific symbol
	 */
	getRawPrice(symbol: CollateralSymbol): bigint | undefined {
		return this.prices[symbol];
	}

	/** Read the prices again once a block: every form's risk is figured from them. Returns the stop */
	keepFresh(): () => void {
		const stops = this.#readings.map((reading) => reading.keepFresh(BLOCK_TIME_MS));
		return () => stops.forEach((stop) => stop());
	}
}

// Export singleton instance
export const prices = new PricesStore();
