import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { pastTheIndex, sources } from './sources';

/**
 * `src/lib/web3state/` is how the app reads and keeps a value and sees a
 * transaction through, and `index.ts` is all of it the rest of the app sees:
 * the value read, the value pushed, the transaction sent, the block clock
 * and invalidation. The cache, its keys and its entries are the layer's
 * own, so a state object or a model can't reach past the rules (an entry emptied, or
 * read, by something that shows no key). Tests may.
 */
const LAYER = 'src/lib/web3state';

describe('pastTheIndex (the scan itself)', () => {
	it('finds an import of a file behind the index, by #lib or by a relative path', () => {
		const source = [
			"import { Web3Value } from '#lib/web3state/index.js';",
			"import { entryFor } from '#lib/web3state/cache.svelte.js';",
			"import { hashKey } from '../web3state/cache.svelte.js';"
		].join('\n');
		expect(pastTheIndex(LAYER, 'src/lib/state/x.svelte.ts', source)).toEqual([
			'#lib/web3state/cache.svelte.js',
			'../web3state/cache.svelte.js'
		]);
	});
});

describe('src/lib/web3state', () => {
	it('is imported through its index from everywhere else in src', () => {
		const violations = sources('src')
			.filter((file) => !file.startsWith(`${LAYER}/`))
			.flatMap((file) =>
				pastTheIndex(LAYER, file, readFileSync(file, 'utf8')).map(
					(specifier) => `${file}: ${specifier}`
				)
			);
		expect(violations).toEqual([]);
	});
});
