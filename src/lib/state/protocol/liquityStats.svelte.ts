import type {
	CollateralSymbol,
	LiquityStats,
	BranchStats,
	BoldYieldSource,
	VaultStats
} from '#lib/types/index.js';
import { LIQUITY_STATS_URL } from '#lib/internals/web3/env.js';
import { fetchJson, isJsonObject } from '#lib/utils/fetchJson.js';
import { Web3Value } from '#lib/web3state/index.js';
import { SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { parseEther } from 'viem';

// Parse string to bigint with 18 decimals, returns null if invalid
function parseBigint(value: string | number | undefined | null): bigint | null {
	if (value === undefined || value === null || value === '') return null;
	try {
		// The API returns human-readable decimal strings (e.g. "0.0342",
		// "30585472.588886846964484396") — NOT wei. BigInt(value) throws on
		// them, which would leave the whole state object null.
		if (typeof value === 'string') {
			return parseEther(value);
		}
		// Handle number values (need to convert to wei)
		return BigInt(Math.floor(value * 1e18));
	} catch {
		return null;
	}
}

// Raw API response types
interface RawVaultStats {
	protocol: string;
	asset: string;
	link: string;
	weekly_apr: number;
	total_apr: string;
	tvl: number;
}

interface RawStatsResponse {
	total_bold_supply: string;
	total_debt_pending: string;
	total_coll_value: string;
	total_sp_deposits: string;
	total_value_locked: string;
	max_sp_apy: string;
	prices: Record<string, string>;
	boldYield?:
		| {
				asset: string;
				weekly_apr: number | string;
				tvl: number | string;
				link: string;
				protocol: string;
		  }[]
		| null;
	branch: Record<
		string,
		{
			coll_active: string;
			coll_default: string;
			coll_price: string;
			sp_deposits: string;
			interest_accrual_1y: string;
			interest_pending: string;
			batch_management_fees_pending: string;
			// Interest and batch fees accrued but not yet applied: ~100 BOLD, not
			// the branch debt. The branch debt is `debt`.
			debt_pending: string;
			debt?: string;
			interest_rate_avg?: string;
			coll_value: string;
			sp_apy: string;
			sp_apy_avg_1d?: string;
			sp_apy_avg_7d?: string;
			value_locked: string;
		}
	>;
	sBOLD?: RawVaultStats | null;
	yBOLD?: RawVaultStats | null;
}

/**
 * The validate hook: the body has the shape `transformStats` walks into, so
 * a response of another shape is a failed read, tried again, and not stats of
 * dashes kept as loaded. Each figure is parsed on its own (`parseBigint`), and
 * a branch the API leaves out blanks that branch only.
 */
function parseStatsResponse(data: unknown): RawStatsResponse {
	const optionalObject = (value: unknown) => value == null || isJsonObject(value);
	const fits =
		isJsonObject(data) &&
		isJsonObject(data.branch) &&
		Object.values(data.branch).every(isJsonObject) &&
		isJsonObject(data.prices) &&
		(data.boldYield == null ||
			(Array.isArray(data.boldYield) && data.boldYield.every(isJsonObject))) &&
		optionalObject(data.sBOLD) &&
		optionalObject(data.yBOLD);
	if (!fits) throw new Error('The Liquity API answered with an unexpected shape');
	return data as unknown as RawStatsResponse;
}

// Transform raw API response to typed stats
function transformStats(raw: RawStatsResponse): LiquityStats {
	// Transform branch data with symbol normalization (WETH -> ETH)
	const branchData: Record<CollateralSymbol, BranchStats> = {} as Record<
		CollateralSymbol,
		BranchStats
	>;

	for (const [symbol, branch] of Object.entries(raw.branch)) {
		let normalizedSymbol = symbol.toUpperCase() as CollateralSymbol;
		if (normalizedSymbol === ('WETH' as CollateralSymbol)) {
			normalizedSymbol = 'ETH';
		}

		branchData[normalizedSymbol] = {
			collActive: parseBigint(branch.coll_active),
			collDefault: parseBigint(branch.coll_default),
			collPrice: parseBigint(branch.coll_price),
			spDeposits: parseBigint(branch.sp_deposits),
			interestAccrual1y: parseBigint(branch.interest_accrual_1y),
			interestPending: parseBigint(branch.interest_pending),
			batchManagementFeesPending: parseBigint(branch.batch_management_fees_pending),
			debtPending: parseBigint(branch.debt_pending),
			debt: parseBigint(branch.debt),
			interestRateAvg: parseBigint(branch.interest_rate_avg),
			collValue: parseBigint(branch.coll_value),
			spApy: parseBigint(branch.sp_apy),
			spApyAvg1d: parseBigint(branch.sp_apy_avg_1d),
			spApyAvg7d: parseBigint(branch.sp_apy_avg_7d),
			valueLocked: parseBigint(branch.value_locked)
		};
	}

	// Transform prices
	const prices: Record<string, bigint | null> = {};
	for (const [symbol, price] of Object.entries(raw.prices)) {
		prices[symbol] = parseBigint(price);
	}

	// Transform bold yield sources
	const boldYield: BoldYieldSource[] = (raw.boldYield ?? []).map((item) => ({
		asset: item.asset,
		weeklyApr: parseBigint(item.weekly_apr),
		tvl: parseBigint(item.tvl),
		link: item.link,
		protocol: item.protocol
	}));

	// Transform vault stats
	const sBOLD: VaultStats | null = raw.sBOLD
		? {
				protocol: raw.sBOLD.protocol,
				asset: raw.sBOLD.asset,
				link: raw.sBOLD.link,
				weeklyApr: parseBigint(raw.sBOLD.weekly_apr),
				totalApr: raw.sBOLD.total_apr,
				tvl: parseBigint(raw.sBOLD.tvl)
			}
		: null;

	const yBOLD: VaultStats | null = raw.yBOLD
		? {
				protocol: raw.yBOLD.protocol,
				asset: raw.yBOLD.asset,
				link: raw.yBOLD.link,
				weeklyApr: parseBigint(raw.yBOLD.weekly_apr),
				totalApr: raw.yBOLD.total_apr,
				tvl: parseBigint(raw.yBOLD.tvl)
			}
		: null;

	return {
		totalBoldSupply: parseBigint(raw.total_bold_supply),
		totalDebtPending: parseBigint(raw.total_debt_pending),
		totalCollValue: parseBigint(raw.total_coll_value),
		totalSpDeposits: parseBigint(raw.total_sp_deposits),
		totalValueLocked: parseBigint(raw.total_value_locked),
		maxSpApy: parseBigint(raw.max_sp_apy),
		branch: branchData,
		prices,
		boldYield,
		sBOLD,
		yBOLD
	};
}

/** The stats API's figures, as the app holds them */
export async function readLiquityStats(): Promise<LiquityStats> {
	return transformStats(await fetchJson(LIQUITY_STATS_URL, { validate: parseStatsResponse }));
}

// With no URL to fetch from there is nothing to read, and it does not fix itself
const NOT_CONFIGURED = new Error('LIQUITY_STATS_URL is not configured');

// Svelte 5 runes-based liquity stats state object
class LiquityStatsState {
	// Read as a page comes to show a figure from them, unless they were within
	// five blocks: no form acts on them. A failure is read again on its own,
	// so it doesn't last until a reload
	#apiStats = new Web3Value({
		label: 'fetch liquity stats',
		read: readLiquityStats,
		of: () => (LIQUITY_STATS_URL ? [] : null),
		// An API's file, not the chain: no period of its own, and no
		// transaction of the app's shows in it by the time it lands
		every: Infinity,
		freshFor: SLOW_REFRESH_MS,
		invalidatedBy: []
	});

	// Getters, not $deriveds: a page that reads one shows the stats (Web3Value)

	get stats(): LiquityStats | null {
		return this.#apiStats.current;
	}

	get loading(): boolean {
		return this.#apiStats.loading;
	}

	get error(): Error | null {
		return LIQUITY_STATS_URL ? this.#apiStats.error : NOT_CONFIGURED;
	}

	// Check if stats are loaded
	get isLoaded(): boolean {
		return this.stats !== null;
	}

	/**
	 * Get SP APY for a specific branch as percentage
	 */
	getSpApy(symbol: CollateralSymbol): number | null {
		const branch = this.stats?.branch[symbol];
		if (branch?.spApy == null) return null;
		return Number(branch.spApy) / 1e16;
	}

	/**
	 * Get 1-day average SP APY for a specific branch as percentage
	 */
	getSpApy1d(symbol: CollateralSymbol): number | null {
		const branch = this.stats?.branch[symbol];
		if (branch?.spApyAvg1d == null) return null;
		return Number(branch.spApyAvg1d) / 1e16;
	}

	/**
	 * Get 7-day average SP APY for a specific branch as percentage
	 */
	getSpApy7d(symbol: CollateralSymbol): number | null {
		const branch = this.stats?.branch[symbol];
		if (branch?.spApyAvg7d == null) return null;
		return Number(branch.spApyAvg7d) / 1e16;
	}

	/**
	 * Debt-weighted average borrow rate of a branch as a percentage
	 * (e.g. 3.41 for 3.41%)
	 */
	getAvgInterestRate(symbol: CollateralSymbol): number | null {
		const rate = this.stats?.branch[symbol]?.interestRateAvg;
		if (rate === null || rate === undefined) return null;
		return Number(rate) / 1e16;
	}

	/**
	 * Get price for a specific asset
	 */
	getPrice(symbol: string): bigint | null {
		return this.stats?.prices[symbol] ?? null;
	}
}

// Export singleton instance
export const liquityStats = new LiquityStatsState();
