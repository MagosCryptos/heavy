import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources, specifiers } from './sources';

/**
 * `src/lib/query/` is how the app reads and keeps a value, and `index.ts` is
 * all of it the rest of the app sees: the two kinds of query, the block
 * clock and invalidation. The cache, its keys and its entries are the layer's
 * own, so a state object or a model can't reach past the rules (an entry emptied, or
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
			"import { Web3Value } from '#lib/query/index.js';",
			"import { entryFor } from '#lib/query/cache.svelte.js';",
			"import { hashKey } from '../query/cache.svelte.js';"
		].join('\n');
		expect(pastTheEntry('src/lib/state/x.svelte.ts', source)).toEqual([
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
