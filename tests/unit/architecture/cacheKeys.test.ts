import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources.js';

/**
 * A CachedResource names its value in the one query cache by `key`. A keyed
 * one (`argKey`) clears every argument's value under its key, which query-core
 * finds by prefix: another resource whose key begins with the same element
 * would be cleared with it. Stores may share one exact key on purpose (they
 * then share the read); a keyed resource must have its first element alone.
 *
 * Checked here rather than by a throw when a store is created: Vite's hot
 * reload creates a store again, with the same key.
 */

interface Construction {
	where: string;
	/** The first element of the key literal, as written */
	first: string | undefined;
	keyed: boolean;
}

function constructions(file: string, source: string): Construction[] {
	const starts = [...source.matchAll(/new CachedResource\b/g)].map((match) => match.index);
	return starts.map((start, i) => {
		// Up to the next construction: a store's options sit right after `new`
		const options = source.slice(start, starts[i + 1]);
		const line = source.slice(0, start).split('\n').length;
		return {
			where: `${file}:${line}`,
			first: options.match(/\bkey:\s*\[\s*([^,\]\s]+)/)?.[1],
			keyed: /\bargKey:/.test(options)
		};
	});
}

function overlaps(all: Construction[]): string[] {
	return all.flatMap((keyed) =>
		keyed.keyed
			? all
					.filter((other) => other !== keyed && other.first === keyed.first)
					.map((other) => `${keyed.where} clears ${other.where}`)
			: []
	);
}

describe('cache keys', () => {
	const all = sources('src/lib')
		.filter((file) => !file.endsWith('cachedResource.svelte.ts'))
		.flatMap((file) => constructions(file, readFileSync(file, 'utf8')));

	it('are read from every store that holds a resource', () => {
		expect(all.length).toBeGreaterThan(15);
		expect(all.filter((construction) => construction.first === undefined)).toEqual([]);
	});

	it('give no keyed resource a first element that another key begins with', () => {
		expect(overlaps(all)).toEqual([]);
	});

	it('tell a keyed key that another begins with', () => {
		const source = `
			#a = new CachedResource<number, string>({ key: ['earnPositions'], argKey: (a) => a });
			#b = new CachedResource<number>({ key: ['earnPositions', 'stats'] });
			#c = new CachedResource<number>({ key: ['earnTotals'] });
		`;
		expect(overlaps(constructions('fixture.ts', source))).toEqual([
			'fixture.ts:2 clears fixture.ts:3'
		]);
	});
});
