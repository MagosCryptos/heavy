import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * How a module is named in an import: by its file, with the extension.
 * `#lib/internals/protocol/rules.js` has always been; a relative import now is too
 * (`./chainIndex.js`, `./wallet.svelte.js` for a runes module, `./index.js`
 * for a directory). Most were bare (159 against 19), which left two
 * spellings of the same thing and no way to tell which a new file should
 * use. `src/config` is read by Node as well (vite.config.ts), which needs
 * the real extension (`.ts`), and `./$types` is SvelteKit's, generated.
 */
const files = [...sources('src/lib'), ...sources('src/routes')];
const GENERATED = new Set(['./$types']);
const HAS_EXTENSION = /\.(js|svelte|ts|css|json)$/;

describe('import specifiers', () => {
	it('reads the files it means to check', () => {
		expect(files.length).toBeGreaterThan(200);
		expect(files.some((file) => file.endsWith('.svelte'))).toBe(true);
	});

	it('names a relative import’s file with its extension', () => {
		const bare = files.flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) => specifier.startsWith('.') && !GENERATED.has(specifier))
				.filter((specifier) => !HAS_EXTENSION.test(specifier))
				.map((specifier) => `${file} imports '${specifier}'`)
		);

		expect(bare).toEqual([]);
	});

	it('imports src/lib through #lib, with the extension', () => {
		const wrong = files.flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) => specifier.startsWith('#lib/') && !HAS_EXTENSION.test(specifier))
				.map((specifier) => `${file} imports '${specifier}'`)
		);

		expect(wrong).toEqual([]);
	});

	it('has no $lib import, which SvelteKit 3 no longer provides', () => {
		const old = files.flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) => specifier.startsWith('$lib'))
				.map((specifier) => `${file} imports '${specifier}'`)
		);

		expect(old).toEqual([]);
	});
});
