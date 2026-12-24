import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { pastTheIndex, sources, withoutComments } from './sources';

/**
 * `src/lib/web3state/` is how the app reads and keeps a value and sees a
 * transaction through, and `index.ts` is all of it the rest of the app sees:
 * the value read, the value pushed, the transaction sent, the block clock
 * and invalidation. The cache, its keys and its entries are the layer's
 * own, so a state object or a model can't reach past the rules (an entry emptied, or
 * read, by something that shows no key).
 *
 * A test of the app has two doors: the index, and the layer's test kit
 * (`testing.svelte.js`), which holds what a test asks of the layer and the
 * index keeps to itself. The layer's own tests (`tests/unit/web3state/`) go
 * with it and reach what they test. Once the layer is a package no other
 * path into it exists, so a test that imports a file behind the two, or
 * replaces one (`vi.mock`), would have to be written again that day: 52 test
 * files did until 2026-12-24.
 */
const LAYER = 'src/lib/web3state';
const OWN_TESTS = 'tests/unit/web3state/';
const DOORS = [`${LAYER}/index.js`, `${LAYER}/testing.svelte.js`];

/**
 * The files behind the two doors that a test still reaches, all of them, and
 * why. An entry more, or one nothing uses any longer, fails the test.
 */
const BEHIND_THE_DOORS: Record<string, string[]> = {
	// How the layer is told again each time it is loaded: a mock of the file
	// that holds what it was told, which configures the real one (`vi.resetModules`
	// hands a test a layer nobody has told anything)
	'tests/setup.ts': ['config.js'],
	// The layer's timers and its beat, replaced to be run by hand, and to see
	// one stopped. To be driven by the clock a test fakes and by heads it
	// pushes (`chainHeadSeen`) before the layer is taken out
	'tests/integration/troves-state.test.ts': ['blockClock.js', 'poll.js'],
	'tests/integration/flowContext-waiting.test.ts': ['poll.js'],
	'tests/components/routes/account.test.ts': ['poll.js']
};

/** The files of `layer` that the text of `file` imports, loads or replaces, by path */
function reaches(layer: string, file: string, source: string): string[] {
	const named = withoutComments(source).matchAll(
		/(?:\bfrom\s*|\bimport\s*\(\s*|\bvi\s*\.\s*\w+\s*\(\s*)['"]([^'"]+)['"]/g
	);
	const paths = [...named].flatMap(([, specifier]) =>
		specifier!.startsWith('#lib/')
			? [join('src/lib', specifier!.slice('#lib/'.length))]
			: specifier!.startsWith('.')
				? [normalize(join(dirname(file), specifier!))]
				: []
	);
	return [...new Set(paths.filter((path) => path.startsWith(`${layer}/`)))].sort();
}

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

describe('reaches (the scan itself)', () => {
	it('finds a file imported, loaded as it is needed, replaced and named by a relative path, once each', () => {
		const source = [
			"import { show } from '#lib/web3state/testing.svelte.js';",
			"const { invalidate } = await import('#lib/web3state/invalidation.js');",
			"vi.mock('#lib/web3state/poll.js', () => ({ poll: () => stop }));",
			"vi.doMock('#lib/web3state/poll.js', () => ({ poll: () => stop }));",
			"const layer = await importOriginal<typeof import('#lib/web3state/config.js')>();",
			"import { hashKey } from '../../src/lib/web3state/cache.svelte.js';",
			"// vi.mock('#lib/web3state/head.js')",
			"import { wallet } from '#lib/state/index.js';"
		].join('\n');
		expect(reaches(LAYER, 'tests/unit/x.test.ts', source)).toEqual([
			'src/lib/web3state/cache.svelte.js',
			'src/lib/web3state/config.js',
			'src/lib/web3state/invalidation.js',
			'src/lib/web3state/poll.js',
			'src/lib/web3state/testing.svelte.js'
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

	it('is reached by a test of the app through its index and its test kit, but for what the table lists', () => {
		const behind = Object.fromEntries(
			sources('tests')
				// The layer's own tests, and this file, whose scans are tested on such paths
				.filter((file) => !file.startsWith(OWN_TESTS) && !file.endsWith('web3stateEntry.test.ts'))
				.map(
					(file) =>
						[
							file,
							reaches(LAYER, file, readFileSync(file, 'utf8'))
								.filter((path) => !DOORS.includes(path))
								.map((path) => path.slice(LAYER.length + 1))
						] as const
				)
				.filter(([, files]) => files.length > 0)
		);
		expect(behind).toEqual(BEHIND_THE_DOORS);
	});

	// `writeContract` is a transaction's own, handed to its `send` and bound to
	// the chain the transaction is of. One that a door handed out would be
	// called outside any transaction, on whichever chain the app reads by then:
	// every step's was until 2026-12-24 (the index's), and for a day more a
	// test's (the kit's), which passed on a rule no transaction has
	it('hands out no `writeContract`, by either door: of `write.js` the index exports types alone, and the test kit takes nothing', () => {
		const taken = (file: string) => {
			const source = withoutComments(readFileSync(`${LAYER}/${file}`, 'utf8'));
			expect(source).not.toMatch(/\bexport\s*\*/);
			return [
				...source.matchAll(/\b(?:import|export)\s+(type\s+)?\{[^}]*\}\s*from\s*'\.\/write\.js'/g)
			].map(([, type]) => type?.trim() ?? 'not a type');
		};

		expect(taken('index.ts')).toEqual(['type']);
		expect(taken('testing.svelte.ts')).toEqual([]);
	});
});
