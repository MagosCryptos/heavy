import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * `web3state-svelte` is how the app reads and keeps a value and sees a
 * transaction through. Its package has three doors and no other path into it
 * resolves (`exports`): the index, which is all the app takes, and its test
 * kit (`web3state-svelte/testing`, with the stand-ins a mock is made from
 * beside it), which is a test's. An app that took the kit could empty what
 * every page reads.
 */
const LIBRARY = 'web3state-svelte';

/** The specifiers in `source` that take the library by another door than its index */
function besideTheIndex(source: string): string[] {
	return specifiers(source).filter((specifier) => specifier.startsWith(`${LIBRARY}/`));
}

describe('besideTheIndex (the scan itself)', () => {
	it('finds the test kit imported or loaded, and leaves the index', () => {
		const source = [
			"import { Web3Value } from 'web3state-svelte';",
			"import { emptyCache } from 'web3state-svelte/testing';",
			"const { blockAt } = await import('web3state-svelte/testing/stand-ins');"
		].join('\n');
		expect(besideTheIndex(source)).toEqual([
			'web3state-svelte/testing',
			'web3state-svelte/testing/stand-ins'
		]);
	});
});

describe('web3state-svelte', () => {
	it('is taken through its index by the app, never through its test kit', () => {
		const found = sources('src').flatMap((file) =>
			besideTheIndex(readFileSync(file, 'utf8')).map((specifier) => `${file}: ${specifier}`)
		);
		expect(found).toEqual([]);
	});
});
