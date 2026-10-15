import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * The bright status colours (green, orange, red, blue) measure 1.8 to 4.0
 * against the surfaces they were set on as text, under the 4.5:1 WCAG AA asks
 * for: every risk warning, banner, badge and APR was hard to read. Text uses
 * the darker `--color-*-text` shades, which this checks against every surface
 * from the stylesheet, and the bright ones stay for borders, dots and icons.
 */

const STYLES = readFileSync('src/lib/styles/variables.css', 'utf8');

/** The custom properties declared in :root, with var() references resolved */
export function tokens(css: string): Record<string, string> {
	const raw: Record<string, string> = {};
	for (const [, name, value] of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
		raw[name!] = value!.trim();
	}
	const resolve = (value: string): string => {
		const reference = /^var\((--[\w-]+)\)$/.exec(value);
		return reference ? resolve(raw[reference[1]!]!) : value;
	};
	return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name, resolve(value)]));
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two #rrggbb colours */
export function contrast(a: string, b: string): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (light + 0.05) / (dark + 0.05);
}

const AA = 4.5;
const t = tokens(STYLES);

describe('contrast helpers (the check itself)', () => {
	it('matches the known ratios', () => {
		expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
		// The old status colours on a white surface
		expect(contrast('#30d158', '#ffffff')).toBeCloseTo(2.02, 2);
		expect(contrast('#ff9500', '#f5f5f7')).toBeCloseTo(2.02, 2);
	});

	it('resolves a token that refers to another', () => {
		expect(t['--color-error-text']).toBe(t['--color-negative-text']);
		expect(t['--color-positive']).toBe('#30d158');
	});
});

describe('status colours in the stylesheet', () => {
	const SURFACES = [
		'--color-surface',
		'--color-surface-secondary',
		'--color-surface-tertiary',
		'--color-positive-surface',
		'--color-warning-surface',
		'--color-negative-surface',
		'--color-info-surface'
	];

	for (const status of ['positive', 'warning', 'negative', 'info']) {
		it(`reads ${status} text on every surface at ${AA}:1 or better`, () => {
			const text = t[`--color-${status}-text`]!;
			expect(text).toMatch(/^#[0-9a-f]{6}$/i);
			for (const surface of SURFACES) {
				expect(contrast(text, t[surface]!), `${status} on ${surface}`).toBeGreaterThanOrEqual(AA);
			}
		});
	}

	it('reads body text in the content colour on every status surface', () => {
		for (const surface of SURFACES) {
			expect(contrast(t['--color-content']!, t[surface]!), surface).toBeGreaterThanOrEqual(AA);
		}
	});

	// Fills that carry white text: the positive and negative buttons, the
	// critical badge, the step indicators
	it('keeps white text on the positive and negative fills at 4.5:1 or better', () => {
		for (const fill of ['--color-positive-text', '--color-negative-text']) {
			expect(contrast('#ffffff', t[fill]!), fill).toBeGreaterThanOrEqual(AA);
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
