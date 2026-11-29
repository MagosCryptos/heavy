import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources.js';

/**
 * A Web3Query asked for under a key (a store's) names its value in the one
 * query cache by `key`. One read for an argument (`argKey`) forgets every argument's value
 * under its key, which query-core finds by prefix: another query whose key
 * begins with the same element would be forgotten with it. Stores may share
 * one exact key on purpose (they then share the read); a query read for an
 * argument must have its first element alone. A query given a `source` keeps
 * its values under `['derived', ...]`, apart from these, and is not counted.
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
	const starts = [...source.matchAll(/new Web3Query\b/g)].map((match) => match.index);
	return starts.flatMap((start, i) => {
		// Up to the next construction: a store's options sit right after `new`
		const options = source.slice(start, starts[i + 1]);
		const key = options.search(/\bkey:/);
		const reactive = options.search(/\bsource:/);
		if (reactive !== -1 && (key === -1 || reactive < key)) return [];
		const line = source.slice(0, start).split('\n').length;
		return [
			{
				where: `${file}:${line}`,
				first: options.match(/\bkey:\s*\[\s*([^,\]\s]+)/)?.[1],
				keyed: /\bargKey:/.test(options)
			}
		];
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
		.filter((file) => !file.startsWith('src/lib/query/'))
		.flatMap((file) => constructions(file, readFileSync(file, 'utf8')));

	it('are read from every store that holds a query', () => {
		expect(all.length).toBeGreaterThan(15);
		expect(all.filter((construction) => construction.first === undefined)).toEqual([]);
	});

	it('give no query read for an argument a first element that another key begins with', () => {
		expect(overlaps(all)).toEqual([]);
	});

	// A source's keys are kept apart, under ['derived', ...]
	it('tell a key read for an argument that another begins with, and leave a source alone', () => {
		const source = `
			#a = new Web3Query<number, string>({ key: ['earnPositions'], argKey: (a) => a });
			#b = new Web3Query<number>({ key: ['earnPositions', 'stats'] });
			#c = new Web3Query<number>({ key: ['earnTotals'] });
			#d = new Web3Query<number>({ source: () => ({ key: ['earnPositions', 1], read }) });
		`;
		expect(overlaps(constructions('fixture.ts', source))).toEqual([
			'fixture.ts:2 clears fixture.ts:3'
		]);
	});
});
