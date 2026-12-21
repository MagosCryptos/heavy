import { BRANCHES } from '#lib/internals/web3/env.js';
import { parseAbi, zeroAddress } from 'viem';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import { Web3Value, readContract, simulateRead } from '#lib/web3state/index.js';
import { untrack } from 'svelte';

/** What one branch's last price read found */
interface PriceReading {
	/** In 18 decimals; kept from the reading before when this one found none */
	price: bigint | undefined;
	/** Whether it came from the oracle (fresh), the fallback (stale), or neither */
	status: 'fresh' | 'stale' | 'failed';
	/** The branch's oracle has failed: this read found it, or the feed had given up on it before */
	oracleFailed: boolean;
}

// The generated ABI of a price feed leaves this getter out, and Sepolia's test
// feeds don't have it: the call fails there
const PRICE_SOURCE = parseAbi(['function priceSource() view returns (uint8)']);
/** IMainnetPriceFeed.PriceSource.primary: the feed goes by its own oracle */
const PRIMARY = 0;

/**
 * Read a branch's price by simulating PriceFeed.fetchPrice, which computes the
 * live oracle price on a branch shut down for its collateral ratio too, where
 * the lastGoodPrice storage slot stays as the last transaction left it.
 * fetchPrice is state-mutating, so it must run as an eth_call simulation; the
 * zero address lets it run without a connected wallet.
 *
 * It flags an oracle failure only in the call that finds it. Once a branch has
 * been shut down for one, the feed goes by a fallback for good (the last price
 * it recorded, or for a staked ETH whose own oracle failed the lower of that
 * and ETH's price at the token's rate) and flags nothing: priceSource says so.
 *
 * Never throws: it falls back to lastGoodPrice, then to the reading before.
 */
export async function readPrice(
	{ previous }: { previous: PriceReading | null },
	branchId: BranchId
): Promise<PriceReading> {
	const symbol = BRANCHES[branchId]!.symbol;
	const PriceFeed = getBranchContract(branchId, 'PriceFeed');
	const knownFailed = previous?.oracleFailed ?? false;
	const gaveUp = readContract(wagmiConfig, {
		address: PriceFeed.address,
		abi: PRICE_SOURCE,
		functionName: 'priceSource'
	}).then(
		(source) => source !== PRIMARY,
		() => knownFailed
	);

	try {
		const { result } = await simulateRead(wagmiConfig, {
			...PriceFeed,
			functionName: 'fetchPrice',
			account: zeroAddress
		});
		// fetchPrice returns (price, newOracleFailureDetected)
		const [price, justFailed] = result as unknown as [bigint, boolean];
		const oracleFailed = justFailed || (await gaveUp);

		// After a failure the price is the feed's fallback, not the oracle's
		return { price, status: oracleFailed ? 'stale' : 'fresh', oracleFailed };
	} catch (e) {
		const oracleFailed = (await gaveUp) || knownFailed;
		// lastGoodPrice never reverts, but can be stale on shutdown branches
		try {
			const price = await readContract(wagmiConfig, {
				...PriceFeed,
				functionName: 'lastGoodPrice'
			});

			return { price: price as bigint, status: 'stale', oracleFailed };
		} catch (fallbackError) {
			console.warn(`Could not fetch price for ${symbol}, keeping previous value`);
			// Don't clear the price on error, keep the old value
			return { price: previous?.price, status: 'failed', oracleFailed };
		}
	}
}

// One Error, so whatever shows it sees the same one from read to read
const FAILED_PRICES = new Error('Failed to fetch one or more prices');

// Svelte 5 runes-based prices state object
class Prices {
	// One value per branch, each read while something shows it and again once
	// a block: every form's risk is figured from them. Each lands as it does,
	// and a branch whose read found nothing keeps its last price
	#readings = BRANCHES.map(
		(branch) =>
			new Web3Value({
				label: `fetch ${branch.symbol} price`,
				readWith: readPrice,
				of: () => [branch.id]
			})
	);

	#bySymbol<T>(pick: (reading: PriceReading | null) => T): Record<CollateralSymbol, T> {
		return Object.fromEntries(
			BRANCHES.map((branch, i) => [branch.symbol, pick(this.#readings[i]!.current)])
		) as Record<CollateralSymbol, T>;
	}

	#reading(symbol: CollateralSymbol): PriceReading | null {
		const index = BRANCHES.findIndex((branch) => branch.symbol === symbol);
		return this.#readings[index]?.current ?? null;
	}

	// Getters, not $deriveds: a page that reads one shows the prices (Web3Value)

	/** Raw prices in 18 decimal format */
	get prices(): Record<CollateralSymbol, bigint | undefined> {
		return this.#bySymbol((reading) => reading?.price);
	}

	get loading(): boolean {
		return this.#readings.some((reading) => reading.loading);
	}

	/** A branch with neither a fresh price nor a usable fallback */
	get error(): Error | null {
		return this.#readings.some((reading) => reading.current?.status === 'failed')
			? FAILED_PRICES
			: null;
	}

	/** Prices as numbers */
	get formattedPrices(): Record<CollateralSymbol, number | undefined> {
		return this.#bySymbol((reading) =>
			reading?.price !== undefined ? Number(reading.price) / 1e18 : undefined
		);
	}

	/** The branches whose oracle has failed, in branch order */
	get symbolsWithOracleFailure(): CollateralSymbol[] {
		return BRANCHES.map((branch) => branch.symbol).filter((symbol) => this.oracleFailed(symbol));
	}

	/**
	 * Each branch's price as held, reading those not read yet (the calls are
	 * the ones a read of them in progress made, and are answered by it), for a
	 * read that needs them: the safety status. A price that couldn't be read
	 * at all is undefined.
	 */
	async loadedPrices(): Promise<Record<CollateralSymbol, bigint | undefined>> {
		const readings = await Promise.all(
			BRANCHES.map(
				(branch, i) =>
					untrack(() => this.#readings[i]!.current) ?? readPrice({ previous: null }, branch.id)
			)
		);
		return Object.fromEntries(
			BRANCHES.map((branch, i) => [branch.symbol, readings[i]?.price])
		) as Record<CollateralSymbol, bigint | undefined>;
	}

	/**
	 * Get price for a specific symbol: reading it shows that branch's price only
	 */
	getPrice(symbol: CollateralSymbol): number | undefined {
		const price = this.getRawPrice(symbol);
		return price !== undefined ? Number(price) / 1e18 : undefined;
	}

	/**
	 * Whether the symbol's price isn't the oracle's current one: the feed's
	 * fallback, or a previous price kept when no read worked
	 */
	isStale(symbol: CollateralSymbol): boolean {
		const reading = this.#reading(symbol);
		return reading !== null && reading.status !== 'fresh';
	}

	/**
	 * Whether the symbol's oracle has failed. The price is then the protocol's
	 * fallback: what the protocol goes by, wherever the market is. The call that
	 * finds a failure shuts the branch down, but a simulation can't persist that:
	 * until a transaction that accepts the flag lands the branch isn't shut down
	 * (shutdownTime is 0), and every BorrowerOperations write that fetches the
	 * price reverts with NewOracleFailureDetected.
	 */
	oracleFailed(symbol: CollateralSymbol): boolean {
		return this.#reading(symbol)?.oracleFailed ?? false;
	}

	/**
	 * Get raw price (18 decimals) for a specific symbol
	 */
	getRawPrice(symbol: CollateralSymbol): bigint | undefined {
		return this.#reading(symbol)?.price;
	}
}

// Export singleton instance
export const prices = new Prices();
