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
