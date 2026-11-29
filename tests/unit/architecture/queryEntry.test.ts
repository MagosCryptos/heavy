import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources, specifiers } from './sources';

/**
 * `src/lib/query/` is how the app reads and keeps a value, and `index.ts` is
 * all of it the rest of the app sees: the two kinds of query, the block
 * clock and invalidation. The cache, its keys and its entries are the layer's
 * own, so a store or a model can't reach past the rules (an entry emptied, or
 * read, by something that shows no key). Tests may.
 */
const QUERY = 'src/lib/query';

/** The specifiers in `source` that reach into src/lib/query past its index */
export function pastTheEntry(file: string, source: string): string[] {
	return specifiers(source).filter((specifier) => {
		const path = specifier.startsWith('#lib/')
			? join('src/lib', specifier.slice('#lib/'.length))
			: specifier.startsWith('.')
				? normalize(join(dirname(file), specifier))
				: null;
		return path !== null && path.startsWith(`${QUERY}/`) && path !== `${QUERY}/index.js`;
	});
}

describe('pastTheEntry (the scan itself)', () => {
	it('finds an import of a file behind the index, by #lib or by a relative path', () => {
		const source = [
			"import { Web3Query } from '#lib/query/index.js';",
			"import { entryFor } from '#lib/query/cache.svelte.js';",
			"import { hashKey } from '../query/cache.svelte.js';"
		].join('\n');
		expect(pastTheEntry('src/lib/stores/x.svelte.ts', source)).toEqual([
			'#lib/query/cache.svelte.js',
			'../query/cache.svelte.js'
		]);
	});
});

describe('src/lib/query', () => {
	it('is imported through its index from everywhere else in src', () => {
		const violations = sources('src')
			.filter((file) => !file.startsWith(`${QUERY}/`))
			.flatMap((file) =>
				pastTheEntry(file, readFileSync(file, 'utf8')).map((specifier) => `${file}: ${specifier}`)
			);
		expect(violations).toEqual([]);
	});
});

/**
 * A Web3Query lives as long as the page: it never lets go of its key or
 * of the invalidation it registered. Made in a model or a component, it would
 * outlive it without a sound, still read again after every transaction. A
 * value a component reads is a Web3Resource, which its $effect ties to the
 * component.
 */
const QUERY_OWNERS = ['src/lib/stores/', 'src/lib/internals/'];

/** Whether `source` makes a Web3Query */
export function makesWeb3Query(source: string): boolean {
	return /\bnew\s+Web3Query\b/.test(source);
}

describe('makesWeb3Query (the scan itself)', () => {
	it('finds one made with or without its type arguments', () => {
		expect(makesWeb3Query('const a = new Web3Query({ key: [] });')).toBe(true);
		expect(makesWeb3Query('#b = new Web3Query<number, Address>({')).toBe(true);
		expect(makesWeb3Query('const c = new Web3Resource({ source });')).toBe(false);
		expect(makesWeb3Query('// a Web3Query, as a store field')).toBe(false);
	});
});

describe('Web3Query', () => {
	it('is made only by a store or a reader in internals/, which live as long as the page', () => {
		const violations = sources('src')
			.filter((file) => !file.startsWith(`${QUERY}/`))
			.filter((file) => !QUERY_OWNERS.some((owner) => file.startsWith(owner)))
			.filter((file) => makesWeb3Query(readFileSync(file, 'utf8')));
		expect(violations).toEqual([]);
	});
});
