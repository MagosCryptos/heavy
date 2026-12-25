import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { THEMES, contrast, themeTokens } from './themeColors.js';

/**
 * The bright status colours (green, orange, red, blue) measure 1.8 to 4.0
 * against the surfaces they were set on as text, under the 4.5:1 WCAG AA asks
 * for: every risk warning, banner, badge and APR was hard to read. Text uses
 * the darker `--color-*-text` shades, which this checks against the status
 * surfaces in every theme, and the bright ones stay for borders, dots and
 * icons.
 */

const STYLES = readFileSync('src/lib/styles/variables.css', 'utf8');
const AA = 4.5;

// A status colour is the same in every theme; the surfaces it is set on are
// each theme's own (themes.test.ts holds status text to every one of those)
describe('status colours in the stylesheet', () => {
	const STATUS_SURFACES = [
		'--color-positive-surface',
		'--color-warning-surface',
		'--color-negative-surface',
		'--color-info-surface'
	];

	it('resolves a token that refers to another', () => {
		const t = themeTokens(STYLES, 'main');
		expect(t['--color-error-text']).toBe(t['--color-negative-text']);
		expect(t['--color-positive']).toBe('#30d158');
	});

	for (const theme of THEMES) {
		const t = themeTokens(STYLES, theme);

		for (const status of ['positive', 'warning', 'negative', 'info']) {
			it(`${theme}: reads ${status} text on every status surface at ${AA}:1 or better`, () => {
				for (const surface of STATUS_SURFACES) {
					expect(
						contrast(t[`--color-${status}-text`]!, t[surface]!),
						`${status} on ${surface}`
					).toBeGreaterThanOrEqual(AA);
				}
			});
		}

		it(`${theme}: reads body text in the content colour on every status surface`, () => {
			for (const surface of STATUS_SURFACES) {
				expect(contrast(t['--color-content']!, t[surface]!), surface).toBeGreaterThanOrEqual(AA);
			}
		});
	}

	// Fills that carry `--color-on-fill`: the negative button, the critical
	// badge, the step indicators
	it('keeps what is written on the positive and negative fills at 4.5:1 or better', () => {
		const t = themeTokens(STYLES, 'main');
		for (const fill of ['--color-positive-text', '--color-negative-text']) {
			expect(contrast(t['--color-on-fill']!, t[fill]!), fill).toBeGreaterThanOrEqual(AA);
		}
	});
});

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return svelteFiles(path);
		return name.endsWith('.svelte') ? [path] : [];
	});
}

/** Lines where a bright status colour is the text colour (`color:`, not border- or background-) */
export function brightTextColors(source: string): number[] {
	return source
		.split('\n')
		.flatMap((line, i) =>
			/(^|[\s;{])color:\s*var\(--color-(positive|warning|negative|info|success|error)\)/.test(line)
				? [i + 1]
				: []
		);
}

describe('brightTextColors (the scan itself)', () => {
	it('finds a bright colour used as text and not as a border or background', () => {
		expect(brightTextColors('\tcolor: var(--color-warning);')).toEqual([1]);
		expect(brightTextColors('a { color: var(--color-error); }')).toEqual([1]);
		expect(brightTextColors('\tborder-color: var(--color-warning);')).toEqual([]);
		expect(brightTextColors('\tbackground-color: var(--color-positive);')).toEqual([]);
		expect(brightTextColors('\tcolor: var(--color-warning-text);')).toEqual([]);
	});
});

describe('the app’s components', () => {
	it('set no bright status colour as text', () => {
		const offenders = svelteFiles('src').flatMap((file) =>
			brightTextColors(readFileSync(file, 'utf8')).map((line) => `${file}:${line}`)
		);
		expect(offenders).toEqual([]);
	});
});
