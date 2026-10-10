/**
 * A number the way the summaries show it (the Amount component's format):
 * en-US digit grouping and a fixed number of decimals
 */
export function formatNumber(value: number, decimals = 2): string {
	return value.toLocaleString('en-US', {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals
	});
}

/**
 * A BOLD total as a compact dollar figure: $12.3M, $450K, $980. Unknown
 * (null or undefined) shows as "—", never as $0.
 */
export function formatTvl(value: bigint | null | undefined): string {
	if (value === null || value === undefined) return '—';
	const num = Number(value) / 1e18;
	if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1)}M`;
	if (num >= 1_000) return `$${(num / 1_000).toFixed(0)}K`;
	return `$${num.toFixed(0)}`;
}
