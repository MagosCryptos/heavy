import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * A grid track with a minimum width wider than its container pushes the page
 * sideways. The dashboard's positions grid asked for 320px tracks inside the
 * 312px a 360px phone leaves after the page's padding, and scrolled by 8px.
 * A fixed track minimum is written minmax(min(Npx, 100%), 1fr), which a
 * narrow container shrinks, unless it is narrow enough to fit any phone.
 */

/** The widest fixed track minimum that fits inside the narrowest phone's content (360px less 2 × 24px, less margin) */
const MAX_FIXED_TRACK_PX = 240;

/** Lines whose minmax() starts a track at a fixed width that could outgrow its container */
export function wideTracks(source: string): number[] {
	return source.split('\n').flatMap((line, i) => {
		const bare = [...line.matchAll(/minmax\(\s*(\d+)px/g)];
		return bare.some((match) => Number(match[1]) > MAX_FIXED_TRACK_PX) ? [i + 1] : [];
	});
}

function files(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return files(path);
		return /\.(svelte|css)$/.test(name) ? [path] : [];
	});
}

describe('wideTracks (the scan itself)', () => {
	it('finds a track that can outgrow a phone, and not one that shrinks or fits', () => {
		expect(wideTracks('grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));')).toEqual([
			1
		]);
		expect(wideTracks('minmax(280px, 1fr)')).toEqual([1]);
		expect(wideTracks('minmax(min(320px, 100%), 1fr)')).toEqual([]);
		expect(wideTracks('minmax(200px, 1fr)')).toEqual([]);
		expect(wideTracks('minmax(0, 1fr)')).toEqual([]);
	});
});

describe('the app’s grids', () => {
	it('have no fixed track minimum wider than a phone’s content', () => {
		const offenders = files('src').flatMap((file) =>
			wideTracks(readFileSync(file, 'utf8')).map((line) => `${file}:${line}`)
		);
		expect(offenders).toEqual([]);
	});
});
