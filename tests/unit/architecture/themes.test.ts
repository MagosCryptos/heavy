import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { THEMES, contrast, ownDeclarations, themeTokens } from './themeColors.js';

/**
 * The app has five colour themes: the main one, and one for each primary
 * operation (`src/lib/styles/variables.css`). Every colour a component paints
 * is a role, and a theme gives each role its value. This holds each theme to
 * what its roles promise (what is written on a colour can be read there, in
 * every theme), and the components to the roles: none writes a colour of its
 * own, names a role no theme has, or sets text in the accent.
 */

const STYLES = readFileSync('src/lib/styles/variables.css', 'utf8');
const TEXT = 4.5;
const STROKE = 3;

describe('the colour helpers (the check itself)', () => {
	it('measures the known ratios', () => {
		expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
		expect(contrast('#30d158', '#ffffff')).toBeCloseTo(2.02, 2);
	});

	it('works out a neutral from its theme’s hue, and follows a reference', () => {
		const css = `
			:root, [data-theme] { --grey: oklch(0.5 calc(var(--chroma) * 0.1) var(--hue)); --alias: var(--grey); }
			:root, [data-theme='main'] { --hue: 0; --chroma: 0; }
			[data-theme='borrow'] { --hue: 264; --chroma: 2; }`;
		// No chroma: a grey, the same in each channel. oklch(0.5 0 0) is #636363
		expect(themeTokens(css, 'main')['--grey']).toBe('#636363');
		expect(themeTokens(css, 'main')['--alias']).toBe('#636363');
		// The same lightness with a blue's chroma: blue is the strongest channel
		const blue = themeTokens(css, 'borrow')['--grey']!;
		expect(parseInt(blue.slice(5, 7), 16)).toBeGreaterThan(parseInt(blue.slice(1, 3), 16));
	});

	it('refuses a role that no rule declares', () => {
		expect(() => themeTokens(':root { --a: var(--missing); }', 'main')).toThrow('--missing');
	});
});

describe('each theme', () => {
	// A theme that left a role out would take it from the page around it,
	// wherever it is nested: a card's badge in another theme's accent
	it('declares the roles the main theme declares, and no other', () => {
		const roles = ownDeclarations(STYLES, 'main').sort();
		expect(roles.length).toBeGreaterThan(10);
		for (const theme of THEMES) {
			expect(ownDeclarations(STYLES, theme).sort(), theme).toEqual(roles);
		}
	});

	it('has an accent of its own', () => {
		const accents = THEMES.map((theme) => themeTokens(STYLES, theme)['--color-accent']);
		expect(new Set(accents).size).toBe(THEMES.length);
	});

	// What is written, and what it is written on, with the least ratio between
	// them: 4.5:1 for text, 3:1 for a stroke that marks a control
	const SURFACES = [
		'--color-canvas',
		'--color-surface',
		'--color-surface-secondary',
		'--color-surface-tertiary',
		'--color-accent-soft'
	];
	const PAIRS: [on: string, under: string[], least: number][] = [
		['--color-content', SURFACES, TEXT],
		['--color-content-alt', SURFACES, TEXT],
		[
			'--color-content-alt2',
			['--color-canvas', '--color-surface', '--color-surface-secondary'],
			TEXT
		],
		// A button, a chip under the pointer, the page's own nav item
		[
			'--color-accent-content',
			['--color-accent', '--color-accent-hover', '--color-accent-active'],
			TEXT
		],
		// The top bar and the band a page opens with; inverted, a button there
		['--color-stage-content', ['--color-stage', '--color-stage-raised'], TEXT],
		['--color-stage-content-alt', ['--color-stage'], TEXT],
		// A focus ring, an input's border in focus, a checkbox, a slider's thumb
		[
			'--color-accent-line',
			['--color-canvas', '--color-surface', '--color-surface-secondary', '--color-accent-soft'],
			STROKE
		],
		// A status says the same in every theme, and is read in every theme
		...['positive', 'warning', 'negative', 'info'].map(
			(status) => [`--color-${status}-text`, SURFACES, TEXT] as [string, string[], number]
		),
		// The check in a checked box, on the accent's stroke tone
		['--color-surface', ['--color-accent-line'], STROKE]
	];

	for (const theme of THEMES) {
		const t = themeTokens(STYLES, theme);
		for (const [on, under, least] of PAIRS) {
			it(`${theme}: ${on} is read on ${under.length === 1 ? under[0] : `its ${under.length} grounds`} at ${least}:1`, () => {
				for (const ground of under) {
					expect(contrast(t[on]!, t[ground]!), `${on} on ${ground}`).toBeGreaterThanOrEqual(least);
				}
			});
		}
	}

	// On the stage a button is the stage inverted (`[data-stage]`): its fill is
	// what is written on the stage, in both its states
	it('keeps a button on the stage readable under the pointer', () => {
		for (const theme of THEMES) {
			const t = themeTokens(STYLES, theme);
			expect(
				contrast(t['--color-stage']!, t['--color-stage-content-alt']!),
				theme
			).toBeGreaterThanOrEqual(TEXT);
		}
	});
});

function styled(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return styled(path);
		return /\.(svelte|css)$/.test(name) ? [path] : [];
	});
}

/** The colours a source writes itself, where it should name a role */
export function rawColors(source: string): string[] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
	return [
		// A hex colour as a value: after a colon, a space or a quote, not a
		// fragment of a URL or an id
		...[...code.matchAll(/(?<=[:\s'"(,])#[0-9a-f]{3,8}\b(?![\w-])/gi)].map((m) => m[0]),
		...[...code.matchAll(/\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/g)].map((m) => m[0]),
		// A colour by its name, as a declaration's value
		...[...code.matchAll(/:\s*(?:\d+px\s+)?(?:solid\s+)?(white|black)\s*[;}]/g)].map((m) => m[1]!)
	];
}

/** The role names a source reads: `var(--color-accent)` */
function rolesRead(source: string): string[] {
	return [...source.matchAll(/var\((--color-[\w-]+)/g)].map((m) => m[1]!);
}

/** Lines where text is set in the accent: `color:`, not a border or a background */
export function accentAsText(source: string): number[] {
	return source
		.split('\n')
		.flatMap((line, i) =>
			/(^|[\s;{])color:\s*var\(--color-accent(-hover|-active|-line|-soft)?\)/.test(line)
				? [i + 1]
				: []
		);
}

describe('the scans (the checks themselves)', () => {
	it('find a colour written out, and not a role, an id or a link', () => {
		expect(rawColors('a { color: #4b6ef5; }')).toEqual(['#4b6ef5']);
		expect(rawColors('a { background: rgba(0, 0, 0, 0.5); }')).toEqual(['rgba(']);
		expect(rawColors("const c = { ETH: '#627EEA' };")).toEqual(['#627EEA']);
		expect(rawColors('a { color: white; }')).toEqual(['white']);
		expect(rawColors('a { border: 2px solid white; }')).toEqual(['white']);
		expect(rawColors('a { color: var(--color-content); white-space: nowrap; }')).toEqual([]);
		expect(rawColors('<a href="#main-content">Skip</a>')).toEqual([]);
		expect(rawColors('{#if open}<use href="#icon" />{/if}')).toEqual([]);
		expect(rawColors('/* was #4b6ef5 */ a { color: inherit; }')).toEqual([]);
	});

	it('find text set in the accent, and not a fill or what is written on one', () => {
		expect(accentAsText('\tcolor: var(--color-accent);')).toEqual([1]);
		expect(accentAsText('a { color: var(--color-accent-line); }')).toEqual([1]);
		expect(accentAsText('\tbackground-color: var(--color-accent);')).toEqual([]);
		expect(accentAsText('\tborder-color: var(--color-accent-line);')).toEqual([]);
		expect(accentAsText('\tcolor: var(--color-accent-content);')).toEqual([]);
		expect(accentAsText('\ttext-decoration-color: var(--color-accent-line);')).toEqual([]);
	});
});

describe('the app’s components', () => {
	const files = styled('src').filter((file) => file !== 'src/lib/styles/variables.css');

	// The one place a colour is not a role: a token's own colour, which is the
	// token's in every theme
	const OWN_COLORS = ['src/lib/components/ui/TokenIcon.svelte'];

	it('write no colour of their own: each is a role of the theme', () => {
		const offenders = files
			.filter((file) => !OWN_COLORS.includes(file))
			.flatMap((file) => rawColors(readFileSync(file, 'utf8')).map((color) => `${file}: ${color}`));
		expect(offenders).toEqual([]);
	});

	it('still has the exception it lists', () => {
		for (const file of OWN_COLORS) {
			expect(rawColors(readFileSync(file, 'utf8')).length, file).toBeGreaterThan(0);
		}
	});

	it('read only roles the stylesheet declares', () => {
		const declared = new Set(Object.keys(themeTokens(STYLES, 'main')));
		const offenders = files.flatMap((file) =>
			rolesRead(readFileSync(file, 'utf8'))
				.filter((role) => !declared.has(role))
				.map((role) => `${file}: ${role}`)
		);
		expect(offenders).toEqual([]);
	});

	// Colour as a fill says which operation; colour as text says a status. A
	// link is the text's colour, underlined in the accent's stroke tone
	it('set no text in the accent', () => {
		const offenders = files.flatMap((file) =>
			accentAsText(readFileSync(file, 'utf8')).map((line) => `${file}:${line}`)
		);
		expect(offenders).toEqual([]);
	});
});
