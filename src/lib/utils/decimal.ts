// Exact parsing of the numbers users type

import { formatUnits } from 'viem';

// Digits with at most one decimal separator, '.' or ','
const DECIMAL = /^(\d*)(?:[.,](\d*))?$/;

/** Shown next to an amount or rate field whose text isn't a number. */
export const INVALID_NUMBER_MESSAGE = 'Enter a number, like 1.5';

/**
 * What the user typed, as an exact fixed-point bigint with `decimals` places.
 *
 * Accepts digits with at most one decimal separator, '.' or ','. Phones in
 * comma locales offer only ',' on the decimal keypad, and parseFloat reads
 * "4,5" as 4. Anything else returns null instead of being truncated:
 * letters, signs, exponents, grouping separators, an empty field, and more
 * fractional digits than `decimals`. A value the user didn't type must never
 * reach calldata. Surrounding whitespace is ignored, and a trailing
 * separator ("1.") is accepted, since that is "1.5" halfway through typing.
 */
export function parseDecimal(input: string, decimals = 18): bigint | null {
	const match = DECIMAL.exec(input.trim());
	if (!match) return null;

	const whole = match[1] ?? '';
	const fraction = match[2] ?? '';
	if (whole === '' && fraction === '') return null;
	if (fraction.length > decimals) return null;

	const scale = 10n ** BigInt(decimals);
	const fractionUnits = fraction === '' ? 0n : BigInt(fraction.padEnd(decimals, '0'));
	return BigInt(whole === '' ? '0' : whole) * scale + fractionUnits;
}

/**
 * An interest rate typed in percent ("4.5"), as the protocol's 1e18-scaled
 * annual fraction (45000000000000000), exactly. Going through a float
 * instead, parseEther((5.6 / 100).toString()) gives 55999999999999994.
 */
export function parseRatePercent(input: string): bigint | null {
	return parseDecimal(input, 16);
}

/**
 * A 1e18-scaled annual rate as the percent text a rate field shows ("7",
 * "5.5"). With `places`, rounds to that many decimals of a percent first.
 */
export function formatRatePercent(rate: bigint, places?: number): string {
	if (places === undefined) return formatUnits(rate, 16);
	const unit = 10n ** BigInt(16 - places);
	return formatUnits(((rate + unit / 2n) / unit) * unit, 16);
}

/**
 * How an amount is read, when the text could mean something else. A comma is
 * a decimal point here (phones offer no other), and a separator followed by
 * exactly three digits looks like a thousands separator in many places, so
 * "1,000" and "1.000" are both 1, not a thousand: a silent 1000x short. The
 * reading is what the field will send, in plain digits; null for text that
 * can't be misread, or isn't a number.
 */
export function ambiguousReading(input: string, decimals = 18): string | null {
	const text = input.trim();
	if (!text.includes(',') && !/\.\d{3}$/.test(text)) return null;
	const value = parseDecimal(text, decimals);
	return value === null ? null : formatUnits(value, decimals);
}

/** True when a field holds text that isn't a number (empty is not an error). */
export function isInvalidNumber(input: string, decimals = 18): boolean {
	return input.trim() !== '' && parseDecimal(input, decimals) === null;
}

/**
 * A fixed-point bigint as a float, for display maths only (LTV, USD values,
 * liquidation price). Never feed the result back into calldata.
 */
export function toFloat(value: bigint, decimals = 18): number {
	return Number(formatUnits(value, decimals));
}
