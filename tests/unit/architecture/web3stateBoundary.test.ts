import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers, withoutComments } from './sources';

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

/**
 * The one file of the layer that imports a package, and so the list of what
 * the layer takes from the packages it shares with the app, all of it: the
 * functions it runs and the types its own are written in. They are what the
 * package it becomes declares as peer dependencies. Every other file of the
 * layer takes those names from it. Until 2026-12-25 thirteen files imported
 * the packages by name, and a table here was the list.
 */
const SHARED = `${LAYER}/sharedPackages.ts`;

/**
 * The one file of the layer that takes viem's actions, and asks each of the
 * chain's client as viem's own actions ask one another (`getAction`)
 */
const CLIENT_ACTIONS = `${LAYER}/clientActions.ts`;

/**
 * What `source` hands on from packages, name by name: each as the package
 * has it, as it is handed on, and whether only its type
 */
export function handedOn(
	source: string
): { from: string; name: string; as: string; type: boolean }[] {
	const exports = withoutComments(source).matchAll(
		/\bexport\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'".#][^'"]*)['"]/g
	);
	return [...exports].flatMap(([, allTypes, names, from]) =>
		names!
			.split(',')
			// A comment beside a name is no name
			.map((name) => name.replace(/\/\/.*$/gm, '').trim())
			.filter((name) => name !== '')
			.map((name) => {
				const [of, as = of] = name.replace(/^type\s+/, '').split(/\s+as\s+/);
				return {
					from: from!,
					name: of!,
					as: as!,
					type: allTypes !== undefined || name.startsWith('type ')
				};
			})
	);
}

/** The names `source` imports from the layer's file of shared packages */
export function takenFromShared(source: string): string[] {
	const imports = withoutComments(source).matchAll(
		/\bimport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]\.\/sharedPackages\.js['"]/g
	);
	return [...imports].flatMap(([, names]) =>
		names!
			.split(',')
			.map((name) => name.trim().replace(/^type\s+/, ''))
			.filter((name) => name !== '')
	);
}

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

describe('handedOn and takenFromShared (the scans themselves)', () => {
	it('names what is handed on as the package has it and as the layer does, and tells a type from a function', () => {
		const source = [
			"export { getBalance as wagmiGetBalance, type Config } from '@wagmi/core';",
			"export type {\n\tAbi,\n\t// a word on the next\n\tAddress\n} from 'viem';",
			"export { multicall as viemMulticall } from 'viem/actions';",
			"// export { getBlock } from '@wagmi/core';",
			"export { config } from './config.js';"
		].join('\n');
		expect(handedOn(source)).toEqual([
			{ from: '@wagmi/core', name: 'getBalance', as: 'wagmiGetBalance', type: false },
			{ from: '@wagmi/core', name: 'Config', as: 'Config', type: true },
			{ from: 'viem', name: 'Abi', as: 'Abi', type: true },
			{ from: 'viem', name: 'Address', as: 'Address', type: true },
			{ from: 'viem/actions', name: 'multicall', as: 'viemMulticall', type: false }
		]);
	});

	it('names what a file takes from the file of shared packages, and nothing taken from elsewhere', () => {
		const source = [
			"import { wagmiGetBlock, type Config } from './sharedPackages.js';",
			"import type {\n\tAbi,\n\tAddress\n} from './sharedPackages.js';",
			"import { config } from './config.js';"
		].join('\n');
		expect(takenFromShared(source)).toEqual(['wagmiGetBlock', 'Config', 'Abi', 'Address']);
	});
});

describe('the web3state layer and the app', () => {
	it('imports nothing of the app', () => {
		const found = sources(LAYER).flatMap((file) =>
			outsideTheLayer(readFileSync(file, 'utf8')).map((specifier) => `${file}: ${specifier}`)
		);
		expect(found).toEqual([]);
	});

	it('reaches the packages it shares with the app through one file: no other file of the layer names a package', () => {
		const found = sources(LAYER)
			.filter((file) => file !== SHARED)
			.flatMap((file) =>
				specifiers(readFileSync(file, 'utf8'))
					.filter((specifier) => !specifier.startsWith('./'))
					.map((specifier) => `${file}: ${specifier}`)
			);
		expect(found).toEqual([]);
	});

	// A module handed on whole, or imported and used there, names nothing a
	// reader of the file could list
	it('hands each on by name in that file, which does nothing else: no module whole, none imported, none loaded as it is needed', () => {
		const code = withoutComments(readFileSync(SHARED, 'utf8'));
		const byName = [
			...code.matchAll(/\bexport\s+(?:type\s+)?\{[^}]*\}\s*from\s*['"][^'"]+['"]\s*;/g)
		].map(([statement]) => statement);
		expect(byName.length).toBeGreaterThan(0);
		expect(byName.reduce((rest, statement) => rest.replace(statement, ''), code).trim()).toBe('');
	});

	it('hands on under one name what it takes once, and nothing of one name twice', () => {
		const handed = handedOn(readFileSync(SHARED, 'utf8'));
		const twice = (values: string[]) =>
			values.filter((value, index) => values.indexOf(value) !== index);
		expect(twice(handed.map(({ as }) => as))).toEqual([]);
		expect(twice(handed.map(({ from, name }) => `${from}: ${name}`))).toEqual([]);
		expect(outsideTheLayer(readFileSync(SHARED, 'utf8'))).toEqual([]);
	});

	// Called directly, an action of viem's goes past a client's own of that
	// name (`client.extend`), which viem's own actions never do
	it('asks viem’s actions of the client in one file: no other file of the layer takes one', () => {
		const actions = handedOn(readFileSync(SHARED, 'utf8'))
			.filter(({ from }) => from === 'viem/actions')
			.map(({ as }) => as);
		expect(actions.length).toBeGreaterThan(0);
		const takers = sources(LAYER)
			.filter((file) => file !== SHARED)
			.filter((file) =>
				takenFromShared(readFileSync(file, 'utf8')).some((name) => actions.includes(name))
			);
		expect(takers).toEqual([CLIENT_ACTIONS]);
		expect(takenFromShared(readFileSync(CLIENT_ACTIONS, 'utf8'))).toEqual(
			expect.arrayContaining([...actions, 'getAction'])
		);
	});

	// One nothing uses any longer is no longer what the layer takes
	it('hands on what a file of the layer takes, and nothing more', () => {
		const handed = handedOn(readFileSync(SHARED, 'utf8')).map(({ as }) => as);
		const taken = sources(LAYER)
			.filter((file) => file !== SHARED)
			.flatMap((file) => takenFromShared(readFileSync(file, 'utf8')));
		expect([...new Set(taken)].sort()).toEqual([...handed].sort());
	});
});
