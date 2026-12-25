import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Every rounded corner of the app is a squircle (`corner-shape`, set once in
 * `src/app.css`), and a circle stays a circle: a spinner that turns, a
 * slider's thumb, a token's icon. So a rule that rounds by half says `round`
 * itself, and a radius is one of the stylesheet's, which grow together where
 * corners are squircles.
 */

function styled(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return styled(path);
		return /\.(svelte|css)$/.test(name) ? [path] : [];
	});
}

/** The rules of a source that make a circle and don't say its corners are round */
export function circlesLeftToTheDefault(source: string): string[] {
	return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
		.filter(
			([, , body]) => /border-radius:\s*50%/.test(body!) && !/corner-shape:\s*round/.test(body!)
		)
		.map(([, selector]) => selector!.trim().split('\n').at(-1)!.trim());
}

/** The radii a source writes out, where it should name one of the stylesheet's */
export function radiiWrittenOut(source: string): string[] {
	return [...source.matchAll(/border-radius:\s*([^;]+);/g)]
		.map((m) => m[1]!.trim())
		.filter((value) => !/^(var\(--radius-[a-z]+\)|50%|0|inherit)$/.test(value));
}

describe('the scans (the checks themselves)', () => {
	it('find a circle that would be drawn as a squircle', () => {
		expect(circlesLeftToTheDefault('.dot {\n\tborder-radius: 50%;\n}')).toEqual(['.dot']);
		expect(
			circlesLeftToTheDefault('.dot {\n\tborder-radius: 50%;\n\tcorner-shape: round;\n}')
		).toEqual([]);
		expect(circlesLeftToTheDefault('.card {\n\tborder-radius: var(--radius-lg);\n}')).toEqual([]);
	});

	it('find a radius written out', () => {
		expect(radiiWrittenOut('a { border-radius: 4px; }')).toEqual(['4px']);
		expect(radiiWrittenOut('a { border-radius: var(--radius-md); }')).toEqual([]);
		expect(radiiWrittenOut('a { border-radius: 50%; }')).toEqual([]);
	});
});

describe('the app’s corners', () => {
	const files = styled('src');

	it('are squircles: the reset says so for every element', () => {
		const reset = /\*,\s*\*::before,\s*\*::after\s*\{([^}]*)\}/.exec(
			readFileSync('src/app.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
		);
		expect(reset?.[1]).toMatch(/corner-shape:\s*squircle;/);
	});

	it('leave no circle to be drawn as a squircle', () => {
		const offenders = files.flatMap((file) =>
			circlesLeftToTheDefault(readFileSync(file, 'utf8')).map((rule) => `${file}: ${rule}`)
		);
		expect(offenders).toEqual([]);
	});

	it('take every radius from the stylesheet', () => {
		const offenders = files.flatMap((file) =>
			radiiWrittenOut(readFileSync(file, 'utf8')).map((value) => `${file}: ${value}`)
		);
		expect(offenders).toEqual([]);
	});
});
