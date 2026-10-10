import { describe, it, expect } from 'vitest';
import { formatNumber, formatTvl } from '#lib/utils/format.js';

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
