import { describe, it, expect } from 'vitest';
import { parseEther } from 'viem';
import {
	parseDecimal,
	parseRatePercent,
	formatRatePercent,
	isInvalidNumber,
	ambiguousReading,
	toFloat
} from '#lib/utils/decimal.js';

const E18 = 10n ** 18n;

describe('parseDecimal', () => {
	it.each([
		['1', E18],
		['1.5', 15n * 10n ** 17n],
		['0.000000000000000001', 1n],
		['.5', 5n * 10n ** 17n],
		['1.', E18],
		['  2.25  ', 225n * 10n ** 16n],
		['123456789012345678901234567890', 123456789012345678901234567890n * E18]
	])('reads %j exactly', (input, expected) => {
		expect(parseDecimal(input)).toBe(expected);
	});

	it('reads a comma as the decimal separator', () => {
		// iOS decimal keypads in comma locales offer only ','; parseFloat("1,5")
		// is 1, so the old forms silently dropped the fraction
		expect(parseDecimal('1,5')).toBe(15n * 10n ** 17n);
		expect(parseDecimal('0,01')).toBe(10n ** 16n);
	});

	it.each([
		'',
		'   ',
		'.',
		',',
		'1abc',
		'abc',
		'1.2.3',
		'1,2,3',
		'1,234.5',
		'-1',
		'+1',
		'1e18',
		'0x10',
		'1 000',
		'NaN',
		'Infinity'
	])('rejects %j', (input) => {
		expect(parseDecimal(input)).toBeNull();
	});

	it('rejects more fractional digits than the token has, rather than truncating', () => {
		expect(parseDecimal('0.0000000000000000001')).toBeNull();
		expect(parseDecimal('1.1234567', 6)).toBeNull();
		expect(parseDecimal('1.123456', 6)).toBe(1123456n);
	});

	it('handles numbers far beyond float precision', () => {
		// parseFloat would round this to 9007199254740992
		expect(parseDecimal('9007199254740993', 0)).toBe(9007199254740993n);
	});
});

describe('parseRatePercent', () => {
	it.each([
		['5.6', 56n * 10n ** 15n],
		['2.8', 28n * 10n ** 15n],
		['4.1', 41n * 10n ** 15n],
		['4,5', 45n * 10n ** 15n],
		['0.5', 5n * 10n ** 15n],
		['250', 25n * 10n ** 17n]
	])('reads a rate of %s percent as the exact 1e18 fraction', (input, expected) => {
		expect(parseRatePercent(input)).toBe(expected);
	});

	it('differs from the float conversion it replaces where that one was off', () => {
		// The pages used parseEther((parseFloat(rate) / 100).toString())
		expect(parseEther((5.6 / 100).toString())).toBe(55999999999999994n);
		expect(parseRatePercent('5.6')).toBe(56000000000000000n);
	});

	it('round-trips every two-decimal rate in the protocol range', () => {
		for (let hundredths = 50; hundredths <= 25000; hundredths++) {
			const text = `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
			const rate = parseRatePercent(text);
			expect(rate).toBe(BigInt(hundredths) * 10n ** 14n);
			expect(parseRatePercent(formatRatePercent(rate!))).toBe(rate);
		}
	});
});

describe('formatRatePercent', () => {
	it('shows a rate without float noise', () => {
		// The rate page seeded its field with String(Number(rate) / 1e18 * 100),
		// which shows a 7% trove as "7.000000000000001"
		expect(String((Number(7n * 10n ** 16n) / 1e18) * 100)).toBe('7.000000000000001');
		expect(formatRatePercent(7n * 10n ** 16n)).toBe('7');
		expect(formatRatePercent(55n * 10n ** 15n)).toBe('5.5');
		expect(formatRatePercent(5n * 10n ** 15n)).toBe('0.5');
	});

	it('rounds to the given number of decimals of a percent', () => {
		expect(formatRatePercent(55_123456789012345n, 2)).toBe('5.51');
		expect(formatRatePercent(55_499999999999999n, 2)).toBe('5.55');
		expect(formatRatePercent(55_000000000000001n, 2)).toBe('5.5');
		expect(formatRatePercent(55_000000000000001n)).toBe('5.5000000000000001');
	});
});

describe('isInvalidNumber', () => {
	it('flags text that is not a number, but not an empty field', () => {
		expect(isInvalidNumber('1abc')).toBe(true);
		expect(isInvalidNumber('')).toBe(false);
		expect(isInvalidNumber('  ')).toBe(false);
		expect(isInvalidNumber('1,5')).toBe(false);
	});
});

describe('ambiguousReading', () => {
	// "1,000" is 1.000 here, a silent 1000x short of what many readers mean
	it('says how a separator followed by three digits is read', () => {
		expect(ambiguousReading('1,000')).toBe('1');
		expect(ambiguousReading('12,345')).toBe('12.345');
		expect(ambiguousReading('1.000')).toBe('1');
		expect(ambiguousReading(' 2.500 ')).toBe('2.5');
	});

	it('confirms a comma used as the decimal point', () => {
		expect(ambiguousReading('4,5')).toBe('4.5');
		expect(ambiguousReading('0,25')).toBe('0.25');
	});

	it('stays quiet for text that reads as it looks', () => {
		expect(ambiguousReading('1')).toBeNull();
		expect(ambiguousReading('1000')).toBeNull();
		expect(ambiguousReading('1.5')).toBeNull();
		expect(ambiguousReading('0.25')).toBeNull();
		expect(ambiguousReading('1.')).toBeNull();
		expect(ambiguousReading('')).toBeNull();
	});

	it('stays quiet for text that is not a number', () => {
		expect(ambiguousReading('1,000,000')).toBeNull();
		expect(ambiguousReading('1,5abc')).toBeNull();
	});

	it('reads at the field’s own precision', () => {
		expect(ambiguousReading('5,5', 16)).toBe('5.5');
		expect(ambiguousReading('1.00001', 4)).toBeNull();
	});
});

describe('toFloat', () => {
	it('converts for display maths', () => {
		expect(toFloat(15n * 10n ** 17n)).toBe(1.5);
		expect(toFloat(45n * 10n ** 15n, 16)).toBe(4.5);
	});
});
