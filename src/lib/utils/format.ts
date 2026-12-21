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

/**
 * A BOLD figure as 15.3M or 750.5K, with `decimals` digits on those two
 * forms and `smallDecimals` below a thousand
 */
export function formatCompact(value: bigint, decimals: number, smallDecimals = decimals): string {
	const num = Number(value) / 1e18;
	if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(decimals)}M`;
	if (num >= 1_000) return `${(num / 1_000).toFixed(decimals)}K`;
	return num.toFixed(smallDecimals);
}

interface AmountFormat {
	/** Digits after the point; default 2 */
	decimals?: number;
	/** A bigint's own decimals (18 for tokens, 16 for a 1e18 fraction shown as percent) */
	units?: number;
	/** Show a positive value that rounds to zero as <0.01 rather than 0.00; default true */
	dust?: boolean;
	/**
	 * Which way a bigint's digits past `decimals` go; default to the nearest.
	 * What an account holds, or may take at most, is shown rounded down, and
	 * what it must have rounded up, so no page names an amount and refuses it.
	 */
	rounding?: 'down' | 'up';
}

/** "1234567" → "1,234,567" */
function groupThousands(digits: string): string {
	return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A fixed-point bigint rounded to `decimals`, half up unless told, exactly: no float on the way */
function formatFixed(
	value: bigint,
	units: number,
	decimals: number,
	rounding: AmountFormat['rounding']
): string {
	const negative = value < 0n;
	const abs = negative ? -value : value;
	let scaled: bigint;
	if (decimals >= units) {
		scaled = abs * 10n ** BigInt(decimals - units);
	} else {
		const divisor = 10n ** BigInt(units - decimals);
		const carry = rounding === 'down' ? 0n : rounding === 'up' ? divisor - 1n : divisor / 2n;
		scaled = (abs + carry) / divisor;
	}
	const scale = 10n ** BigInt(decimals);
	const whole = groupThousands((scaled / scale).toString());
	const fraction = decimals > 0 ? '.' + (scaled % scale).toString().padStart(decimals, '0') : '';
	return (negative && scaled !== 0n ? '-' : '') + whole + fraction;
}

/**
 * An amount's digits, and whether they stand for dust: a positive value that
 * rounds to zero shows as 0.01 (0.0001 at 4 decimals) with `dust` set, which
 * the caller prints as "<0.01". (Upstream formatting.ts fmtnum.)
 */
export function formatAmountParts(
	value: bigint | number,
	{ decimals = 2, units = 18, dust = true, rounding }: AmountFormat = {}
): { text: string; dust: boolean } {
	if (typeof value === 'number' && Number.isNaN(value)) return { text: '—', dust: false };
	const text =
		typeof value === 'bigint'
			? formatFixed(value, units, decimals, rounding)
			: formatNumber(value, decimals);
	const positive = typeof value === 'bigint' ? value > 0n : value > 0;
	if (dust && decimals > 0 && positive && /^0\.0+$/.test(text)) {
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
	const [whole = '', fraction] = formatUnits(value, units).split('.');
	const negative = whole.startsWith('-');
	const grouped = groupThousands(negative ? whole.slice(1) : whole);
	return (negative ? '-' : '') + grouped + (fraction ? '.' + fraction : '');
}

/** 0xabcd…1234 display form of a 256-bit trove id */
export function shortenTroveId(id: bigint): string {
	const hex = id.toString(16).padStart(64, '0');
	return `0x${hex.slice(0, 4)}…${hex.slice(-4)}`;
}
