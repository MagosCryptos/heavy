import { formatUnits } from 'viem';

/** An address (or any long hex id) where there is little room: its first six characters and last four */
export function shortAddress(address: string): string {
	return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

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

export interface AmountFormat {
	/** Digits after the point; default 2 */
	decimals?: number;
	/** A bigint's own decimals (18 for tokens, 16 for a 1e18 fraction shown as percent) */
	units?: number;
	/** 1.2K, 3.4M, 5.6B */
	compact?: boolean;
	/** Show a positive value that rounds to zero as <0.01 rather than 0.00; default true */
	dust?: boolean;
}

/** "1234567" → "1,234,567" */
function groupThousands(digits: string): string {
	return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A fixed-point bigint rounded half up to `decimals`, exactly: no float on the way */
function formatFixed(value: bigint, units: number, decimals: number): string {
	const negative = value < 0n;
	const abs = negative ? -value : value;
	let scaled: bigint;
	if (decimals >= units) {
		scaled = abs * 10n ** BigInt(decimals - units);
	} else {
		const divisor = 10n ** BigInt(units - decimals);
		scaled = (abs + divisor / 2n) / divisor;
	}
	const scale = 10n ** BigInt(decimals);
	const whole = groupThousands((scaled / scale).toString());
	const fraction = decimals > 0 ? '.' + (scaled % scale).toString().padStart(decimals, '0') : '';
	return (negative && scaled !== 0n ? '-' : '') + whole + fraction;
}

function formatCompact(value: number, decimals: number): string | null {
	// On magnitude, so large negatives compact too
	const abs = Math.abs(value);
	if (abs >= 1_000_000_000) return (value / 1_000_000_000).toFixed(decimals) + 'B';
	if (abs >= 1_000_000) return (value / 1_000_000).toFixed(decimals) + 'M';
	if (abs >= 1_000) return (value / 1_000).toFixed(decimals) + 'K';
	return null;
}

/**
 * An amount's digits, and whether they stand for dust: a positive value that
 * rounds to zero shows as 0.01 (0.0001 at 4 decimals) with `dust` set, which
 * the caller prints as "<0.01". (Upstream formatting.ts fmtnum.)
 */
export function formatAmountParts(
	value: bigint | number,
	{ decimals = 2, units = 18, compact = false, dust = true }: AmountFormat = {}
): { text: string; dust: boolean } {
	if (typeof value === 'number' && Number.isNaN(value)) return { text: '—', dust: false };
	const float = typeof value === 'bigint' ? Number(formatUnits(value, units)) : value;
	if (compact) {
		const short = formatCompact(float, decimals);
		if (short !== null) return { text: short, dust: false };
	}
	const text =
		typeof value === 'bigint' ? formatFixed(value, units, decimals) : formatNumber(value, decimals);
	const positive = typeof value === 'bigint' ? value > 0n : value > 0;
	if (dust && !compact && decimals > 0 && positive && /^0\.0+$/.test(text)) {
		return { text: `0.${'0'.repeat(decimals - 1)}1`, dust: true };
	}
	return { text, dust: false };
}

/** An amount as one string: "<$0.01", "1,234.50 BOLD"; null or undefined as "—" */
export function formatAmount(
	value: bigint | number | null | undefined,
	{ prefix = '', suffix = '', ...format }: AmountFormat & { prefix?: string; suffix?: string } = {}
): string {
	if (value === null || value === undefined) return '—';
	const { text, dust } = formatAmountParts(value, format);
	if (text === '—') return text;
	return `${dust ? '<' : ''}${prefix}${text}${suffix}`;
}

/** Every digit of a fixed-point bigint, trailing zeros trimmed: 4e15 → "0.004" */
export function formatFullAmount(value: bigint, units = 18): string {
	const [whole, fraction] = formatUnits(value, units).split('.');
	const negative = whole.startsWith('-');
	const grouped = groupThousands(negative ? whole.slice(1) : whole);
	return (negative ? '-' : '') + grouped + (fraction ? '.' + fraction : '');
}
