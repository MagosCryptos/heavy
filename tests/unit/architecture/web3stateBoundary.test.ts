import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * `src/lib/web3state/` is a library in waiting: it will be taken out of the app
 * and stand alone. So it imports its own files and the packages it would
 * depend on, and nothing of the app: no `#lib/` module, no SvelteKit one, no
 * constant, type or helper of the app's. What it needs from the app is
 * passed in (`configure`, a reader, a tag).
 */
const LAYER = 'src/lib/web3state';

/** The packages the layer may depend on, each with its subpaths */
const PACKAGES = ['svelte', 'viem', '@wagmi/core'];

/** The specifiers in `source` that reach outside the layer and its packages */
export function outsideTheLayer(source: string): string[] {
	return specifiers(source).filter((specifier) => {
		// Its own files are beside each other: no path climbs out
		if (specifier.startsWith('./')) return false;
		return !PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`));
	});
}

describe('outsideTheLayer (the scan itself)', () => {
	it('lets through the layer’s own files and its packages, subpaths included', () => {
		const source = [
			"import { untrack } from 'svelte';",
			"import { SvelteMap } from 'svelte/reactivity';",
			"import { readContract } from '@wagmi/core';",
			"import type { Abi } from 'viem';",
			"import { config } from './config.js';"
		].join('\n');
		expect(outsideTheLayer(source)).toEqual([]);
	});

	it('finds an import of the app, of SvelteKit, of another package, and a path that climbs out', () => {
		const source = [
			"import { BLOCK_TIME_MS } from '#lib/utils/timing.js';",
			"import { page } from '$app/state';",
			"import { request } from 'graphql-request';",
			"import { wallet } from '../state/index.js';",
			"import { sveltekit } from 'svelte-kit';"
		].join('\n');
		expect(outsideTheLayer(source)).toEqual([
			'#lib/utils/timing.js',
			'$app/state',
			'graphql-request',
			'../state/index.js',
			'svelte-kit'
		]);
	});
});

describe('the web3state layer and the app', () => {
	it('imports nothing of the app', () => {
		const found = sources(LAYER).flatMap((file) =>
			outsideTheLayer(readFileSync(file, 'utf8')).map((specifier) => `${file}: ${specifier}`)
		);
		expect(found).toEqual([]);
	});
});
