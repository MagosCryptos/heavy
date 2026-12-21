import { describe, it, expect } from 'vitest';
import {
	formatNumber,
	formatTvl,
	formatCompact,
	formatAmount,
	formatAmountParts,
	formatFullAmount,
	shortAddress,
	shortenTroveId
} from '#lib/utils/format.js';

const WAD = 10n ** 18n;

describe('formatNumber', () => {
	it('groups digits and fixes the decimals', () => {
		expect(formatNumber(32288)).toBe('32,288.00');
		expect(formatNumber(76.88, 1)).toBe('76.9');
	});
});

// The dashboard and the earn page each had a formatTvl, with different
// output; the dashboard printed "$-" for an unknown pool
describe('formatTvl', () => {
	it('compacts a BOLD total to dollars', () => {
		expect(formatTvl(12_345_678n * WAD)).toBe('$12.3M');
		expect(formatTvl(450_200n * WAD)).toBe('$450K');
		expect(formatTvl(980n * WAD)).toBe('$980');
		expect(formatTvl(0n)).toBe('$0');
	});

	it('shows an unknown total as unknown, not $0', () => {
		expect(formatTvl(null)).toBe('—');
		expect(formatTvl(undefined)).toBe('—');
	});
});

describe('formatCompact', () => {
	it('shows millions and thousands with the decimals given, and a smaller figure with its own', () => {
		expect(formatCompact(4_255_500n * WAD, 2)).toBe('4.26M');
		expect(formatCompact(500_000n * WAD, 2)).toBe('500.00K');
		expect(formatCompact(500n * WAD, 2)).toBe('500.00');
		expect(formatCompact(15_300_000n * WAD, 1, 0)).toBe('15.3M');
		expect(formatCompact(750_500n * WAD, 1, 0)).toBe('750.5K');
		expect(formatCompact(499n * WAD, 1, 0)).toBe('499');
	});

	it('switches form exactly at a thousand and a million', () => {
		expect(formatCompact(999n * WAD, 0)).toBe('999');
		expect(formatCompact(1_000n * WAD, 0)).toBe('1K');
		expect(formatCompact(1_000_000n * WAD, 0)).toBe('1M');
	});
});

// Amount converted every bigint to a float first and printed dust as 0.00
describe('formatAmount', () => {
	it('formats a bigint exactly, rounding half up', () => {
		// 2^53 + 1 wei of a whole token: a float would lose the last digit
		expect(formatAmount(9_007_199_254_740_993n * WAD, { decimals: 0 })).toBe(
			'9,007,199,254,740,993'
		);
		expect(formatAmount(1_234_565n * 10n ** 13n)).toBe('12.35');
		expect(formatAmount(1_234_564_999n * 10n ** 10n)).toBe('12.35');
		expect(formatAmount(1_234_549_999n * 10n ** 10n)).toBe('12.35');
		expect(formatAmount(1_234_499_999n * 10n ** 10n)).toBe('12.34');
		expect(formatAmount(-1_500n * WAD, { decimals: 1 })).toBe('-1,500.0');
	});

	// A wallet of 100.996 LQTY read "101.00", and 101 was then refused
	it('rounds what is held down and what is needed up, exact amounts neither way', () => {
		const milli = 10n ** 15n;
		expect(formatAmount(100_996n * milli, { rounding: 'down' })).toBe('100.99');
		expect(formatAmount(10_010_004n * milli, { rounding: 'up' })).toBe('10,010.01');
		for (const rounding of ['down', 'up'] as const) {
			expect(formatAmount(100_990n * milli, { rounding })).toBe('100.99');
			expect(formatAmount(0n, { rounding })).toBe('0.00');
		}
		// Dust is still named: never "0.00" for something, nor "0.01" for less
		expect(formatAmount(6n * milli, { rounding: 'down' })).toBe('<0.01');
		expect(formatAmount(4n * milli, { rounding: 'up' })).toBe('0.01');
	});

	it('reads other units: a 1e18 fraction as a percentage at 16', () => {
		expect(formatAmount(55_000000000000000n, { units: 16, suffix: '%' })).toBe('5.50%');
	});

	it('shows a positive value that rounds to zero as dust', () => {
		expect(formatAmountParts(4_000_000_000_000_000n)).toEqual({ text: '0.01', dust: true });
		expect(formatAmount(4_000_000_000_000_000n)).toBe('<0.01');
		expect(formatAmount(4_000_000_000_000_000n, { prefix: '$' })).toBe('<$0.01');
		expect(formatAmount(10n ** 13n, { decimals: 4, suffix: ' ETH' })).toBe('<0.0001 ETH');
		expect(formatAmount(0.004)).toBe('<0.01');
	});

	it('shows zero, negatives and integers without dust', () => {
		expect(formatAmount(0n)).toBe('0.00');
		expect(formatAmount(0)).toBe('0.00');
		expect(formatAmount(-4_000_000_000_000_000n)).toBe('0.00');
		expect(formatAmount(4n * 10n ** 17n, { decimals: 0 })).toBe('0');
	});

	it('shows an unknown value as "—", without prefix or suffix', () => {
		expect(formatAmount(null, { prefix: '$' })).toBe('—');
		expect(formatAmount(undefined, { suffix: ' BOLD' })).toBe('—');
	});

	it('matches formatNumber for a number', () => {
		expect(formatAmount(32288)).toBe(formatNumber(32288));
		expect(formatAmount(76.88, { decimals: 1 })).toBe(formatNumber(76.88, 1));
	});
});

describe('formatFullAmount', () => {
	it('prints every digit, trailing zeros trimmed, grouped', () => {
		expect(formatFullAmount(4_000_000_000_000_000n)).toBe('0.004');
		expect(formatFullAmount(1_234_567_890_123_456_789_012n)).toBe('1,234.567890123456789012');
		expect(formatFullAmount(2_000n * WAD)).toBe('2,000');
		expect(formatFullAmount(-1n)).toBe('-0.000000000000000001');
		expect(formatFullAmount(55_000000000000000n, 16)).toBe('5.5');
	});
});

describe('shortAddress', () => {
	it('keeps the first six characters and the last four, joined by an ellipsis', () => {
		expect(shortAddress('0x1234567890123456789012345678901234567890')).toBe('0x1234…7890');
		expect(shortAddress('0xAbCdEf0123456789aBcDeF0123456789aBcDeF01')).toBe('0xAbCd…eF01');
	});

	// A trove id is hex too
	it('shortens a trove id the same way', () => {
		expect(shortAddress('0x6a5f2f8b3c1d9e07')).toBe('0x6a5f…9e07');
	});
});

describe('shortenTroveId', () => {
	it('shortens a 256-bit id to 0xhead…tail', () => {
		const id = BigInt('0x' + 'abcd' + '0'.repeat(56) + '1234');
		expect(shortenTroveId(id)).toBe('0xabcd…1234');
	});

	it('pads short ids to the full 64 hex chars', () => {
		expect(shortenTroveId(5n)).toBe('0x0000…0005');
	});
});
