import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, normalize } from 'path';

/**
 * Which directory of src/lib may import which (backlog N42). Ten directories
 * once formed a cycle (web3, utils, graphql, stores, transactions, troves,
 * earn, governance, sbold, legacy), held open by five imports that went the
 * wrong way; the only thing keeping it from a real file-level cycle was that
 * `troves/` and `stores/` imported `transactions/troveData` by path instead of
 * through `transactions/index`, which re-exports the stores. Now the
 * directions are a table, and an import outside it fails here.
 *
 * Read it bottom up: a directory may import the ones it lists and nothing
 * else. `components` is the app shell and may import any of them, and
 * `src/config` is a leaf nothing in it imports from src/lib.
 */
const MAY_IMPORT: Record<string, string[]> = {
	types: [],
	abi: [],
	styles: [],
	utils: [],
	web3: ['abi', 'types', 'utils'],
	graphql: ['utils', 'web3'],
	validation: ['utils'],
	about: ['types', 'web3'],
	leverage: ['types', 'utils', 'web3'],
	forms: ['stores', 'types', 'utils', 'validation', 'web3'],
	earn: ['types', 'utils', 'web3'],
	governance: ['types', 'utils', 'web3'],
	sbold: ['abi', 'types', 'utils', 'web3'],
	legacy: ['abi', 'types', 'utils', 'web3'],
	troves: ['graphql', 'types', 'utils', 'web3'],
	stores: [
		'abi',
		'earn',
		'governance',
		'graphql',
		'legacy',
		'sbold',
		'troves',
		'types',
		'utils',
		'web3'
	],
	transactions: [
		'abi',
		'governance',
		'graphql',
		'legacy',
		'sbold',
		'stores',
		'troves',
		'types',
		'utils',
		'web3'
	]
};

// The app shell reaches everything; the table has no entry for it
const UNRESTRICTED = new Set(['components']);

const LIB = 'src/lib';

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return sources(path);
		return /\.(ts|svelte)$/.test(name) ? [path] : [];
	});
}

function specifiers(source: string): string[] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!);
}

/** The src/lib directory (or 'config') a specifier reaches from `file`, or null for a package */
function targetOf(file: string, specifier: string): string | null {
	let path: string;
	if (specifier.startsWith('#lib/')) path = join(LIB, specifier.slice('#lib/'.length));
	else if (specifier.startsWith('.')) path = normalize(join(dirname(file), specifier));
	else return null;

	if (path.startsWith('src/config')) return 'config';
	if (!path.startsWith(`${LIB}/`)) return null;
	return path.slice(LIB.length + 1).split('/')[0]!;
}

interface Import {
	file: string;
	specifier: string;
	from: string;
	to: string;
}

const imports: Import[] = sources(LIB).flatMap((file) => {
	const from = file.slice(LIB.length + 1).split('/')[0]!;
	return specifiers(readFileSync(file, 'utf8')).flatMap((specifier): Import[] => {
		const to = targetOf(file, specifier);
		return to && to !== from ? [{ file, specifier, from, to }] : [];
	});
});

describe('layers', () => {
	it('has an entry for every directory of src/lib', () => {
		const directories = readdirSync(LIB).filter((name) => statSync(join(LIB, name)).isDirectory());

		expect(directories.sort()).toEqual([...Object.keys(MAY_IMPORT), ...UNRESTRICTED].sort());
	});

	it('imports only what the directory may import', () => {
		const violations = imports
			.filter(({ from, to }) => to !== 'config' && !UNRESTRICTED.has(from))
			.filter(({ from, to }) => !MAY_IMPORT[from]?.includes(to))
			.map(
				({ file, specifier, from }) =>
					`${file} imports ${specifier}, but ${from} may import only: ${MAY_IMPORT[from]?.join(', ') || 'nothing'}`
			);

		expect(violations).toEqual([]);
	});

	// A table that allows an import nothing makes is a door left open: the
	// edge it names can come back without a test failing
	it('allows nothing that no file imports', () => {
		const used = new Set(imports.map(({ from, to }) => `${from} -> ${to}`));
		const unused = Object.entries(MAY_IMPORT).flatMap(([from, targets]) =>
			targets.filter((to) => !used.has(`${from} -> ${to}`)).map((to) => `${from} -> ${to}`)
		);

		expect(unused).toEqual([]);
	});

	// So that a violation can't be fixed by allowing the opposite direction too
	it('has a table with no cycle', () => {
		const visiting: string[] = [];
		const done = new Set<string>();
		const cycle: string[][] = [];

		const visit = (directory: string) => {
			if (done.has(directory)) return;
			const at = visiting.indexOf(directory);
			if (at !== -1) {
				cycle.push([...visiting.slice(at), directory]);
				return;
			}
			visiting.push(directory);
			for (const to of MAY_IMPORT[directory] ?? []) visit(to);
			visiting.pop();
			done.add(directory);
		};
		Object.keys(MAY_IMPORT).forEach(visit);

		expect(cycle.map((path) => path.join(' -> '))).toEqual([]);
	});

	it('keeps src/config free of src/lib', () => {
		const fromConfig = sources('src/config').flatMap((file) =>
			specifiers(readFileSync(file, 'utf8')).filter(
				(specifier) =>
					specifier.startsWith('#lib/') ||
					(specifier.startsWith('.') &&
						normalize(join(dirname(file), specifier)).startsWith(`${LIB}/`))
			)
		);

		expect(fromConfig).toEqual([]);
	});
});
