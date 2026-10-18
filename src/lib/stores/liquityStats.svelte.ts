import type {
	CollateralSymbol,
	LiquityStats,
	BranchStats,
	BoldYieldSource,
	VaultStats
} from '#lib/types/index.js';
import { LIQUITY_STATS_URL } from '#lib/web3/env.js';
import { fetchJson } from '#lib/utils/fetchJson.js';
import { parseEther } from 'viem';

// Parse string to bigint with 18 decimals, returns null if invalid
function parseBigint(value: string | number | undefined | null): bigint | null {
	if (value === undefined || value === null || value === '') return null;
	try {
		// The API returns human-readable decimal strings (e.g. "0.0342",
		// "30585472.588886846964484396") — NOT wei. BigInt(value) throws on
		// them, which used to null out the whole store in production.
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
interface RawBranchStats {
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

interface RawBoldYieldItem {
	asset: string;
	weekly_apr: number | string;
	tvl: number | string;
	link: string;
	protocol: string;
}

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
	boldYield?: RawBoldYieldItem[] | null;
	branch: Record<string, RawBranchStats>;
	sBOLD?: RawVaultStats | null;
	yBOLD?: RawVaultStats | null;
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

// How long after a failed fetch ensureLoaded tries again
const RETRY_AFTER_MS = 30_000;

// Svelte 5 runes-based liquity stats store
class LiquityStatsStore {
	stats = $state<LiquityStats | null>(null);
	loading = $state(false);
	error = $state<Error | null>(null);
	lastUpdated = $state<Date | null>(null);

	// When the last fetch failed, for ensureLoaded to try again after a while
	#failedAt: number | null = null;

	// Check if stats URL is configured
	get isConfigured(): boolean {
		return Boolean(LIQUITY_STATS_URL);
	}

	// Check if stats are loaded
	get isLoaded(): boolean {
		return this.stats !== null;
	}

	// Get max SP APY as percentage (e.g., 8.5 for 8.5%)
	get maxSpApyPercent(): number | null {
		// Not `!maxSpApy`: 0n is a figure, which that would read as none
		if (this.stats?.maxSpApy == null) return null;
		return Number(this.stats.maxSpApy) / 1e16; // Convert from 18 decimals to percentage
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

	/**
	 * Fetch the stats unless they are loaded or loading, or failed lately.
	 * Only the dashboard fetches them on its own; pages that show a figure
	 * from them call this so a direct visit still gets it. A failure is tried
	 * again once RETRY_AFTER_MS has passed, so it doesn't last until a reload;
	 * an unconfigured URL is not one that fixes itself.
	 */
	ensureLoaded(): void {
		if (this.stats || this.loading) return;
		if (this.error) {
			const retryable = this.#failedAt !== null && Date.now() - this.#failedAt >= RETRY_AFTER_MS;
			if (!retryable) return;
		}
		void this.fetchStats();
	}

	/**
	 * Fetch stats from Liquity API
	 */
	async fetchStats(): Promise<void> {
		if (typeof window === 'undefined') return;

		if (!LIQUITY_STATS_URL) {
			this.error = new Error('LIQUITY_STATS_URL is not configured');
			return;
		}

		this.loading = true;
		this.error = null;

		try {
			const raw = await fetchJson<RawStatsResponse>(LIQUITY_STATS_URL);
			this.stats = transformStats(raw);
			this.lastUpdated = new Date();
			this.#failedAt = null;
		} catch (e) {
			this.#failedAt = Date.now();
			this.error = e instanceof Error ? e : new Error('Failed to fetch liquity stats');
			console.error('Failed to fetch liquity stats:', e);
		} finally {
			this.loading = false;
		}
	}
}

// Export singleton instance
export const liquityStats = new LiquityStatsStore();
