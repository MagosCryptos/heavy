import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources, specifiers } from './sources';

/**
 * Which directory of src/lib may import which (backlog N42). Ten directories
 * once formed a cycle (web3, utils, graphql, state objects, transactions, troves,
 * earn, governance, sbold, legacy), held open by five imports that went the
 * wrong way; the only thing keeping it from a real file-level cycle was that
 * `troves/` and `state/` imported `transactions/troveData` by path instead of
 * through `transactions/index`, which re-exports the state objects. Now the
 * directions are a table, and an import outside it fails here.
 *
 * Read it bottom up: a directory may import the ones it lists and nothing
 * else. Every `internals/<name>` is a layer of its own, and no route or
 * component imports any of them (internals.test.ts, and here: `components`
 * has a row of its own). `state` is sorted by topic and holds two layers,
 * told apart by its barrel: `state` is the barrel and the files it exports
 * from (the state objects, made once), which `transactions` imports, and
 * `state (models)` is every other file (what a page or a component makes for
 * itself, and the rules and facts the UI may know), which reads the state
 * objects and names the flows' requests, so it sits above `transactions`.
 * A state object's file that imported a model's would fail here.
 * `internals/protocol` holds the protocol's rules, and
 * the readers import it, never the reverse. `web3state` (how a value is read and
 * kept) imports nothing of src/lib: it is a library in waiting, told what it
 * needs (web3stateBoundary.test.ts), and every reader calls its reads of the
 * chain. `src/config` is a leaf nothing in it imports from src/lib.
 */
const MAY_IMPORT: Record<string, string[]> = {
	types: [],
	'internals/abi': [],
	styles: [],
	utils: [],
	web3state: [],
	'internals/web3': ['internals/abi', 'web3state', 'types', 'utils'],
	'internals/protocol': ['types', 'utils'],
	'internals/graphql': ['internals/web3', 'web3state', 'types', 'utils'],
	'internals/earn': ['internals/web3', 'web3state', 'types', 'utils'],
	'internals/governance': [
		'internals/abi',
		'internals/graphql',
		'internals/protocol',
		'internals/web3',
		'web3state',
		'types',
		'utils'
	],
	'internals/legacy': [
		'internals/abi',
		'internals/protocol',
		'internals/web3',
		'web3state',
		'types'
	],
	'internals/leverage': ['internals/protocol', 'internals/web3', 'web3state', 'types'],
	'internals/redemption': ['internals/protocol', 'internals/web3', 'web3state', 'types'],
	'internals/sbold': ['internals/abi', 'internals/web3', 'web3state', 'types'],
	'internals/troves': [
		'internals/graphql',
		'internals/protocol',
		'internals/web3',
		'web3state',
		'types'
	],
	// What sends: the recipes, and what builds, simulates and words a step
	'internals/recipes': [
		'internals/abi',
		'internals/governance',
		'internals/legacy',
		'internals/leverage',
		'internals/protocol',
		'internals/sbold',
		'internals/troves',
		'internals/web3',
		'web3state',
		'types'
	],
	state: [
		'internals/earn',
		'internals/governance',
		'internals/graphql',
		'internals/legacy',
		'internals/protocol',
		'internals/sbold',
		'internals/troves',
		'internals/web3',
		'web3state',
		'types',
		'utils'
	],
	'state (models)': [
		'internals/earn',
		'internals/recipes',
		'internals/governance',
		'internals/legacy',
		'internals/leverage',
		'internals/protocol',
		'internals/redemption',
		'internals/sbold',
		'internals/troves',
		'internals/web3',
		'web3state',
		'state',
		'types',
		'utils'
	],
	// The UI draws with state objects, models and flows, and with no `internals/<name>`;
	// a component's own value is a Web3Value
	components: ['web3state', 'state', 'state (models)', 'types', 'utils']
};

const LIB = 'src/lib';

/** The path a specifier reaches from `file`, or null for a package */
function pathOf(file: string, specifier: string): string | null {
	if (specifier.startsWith('#lib/')) return join(LIB, specifier.slice('#lib/'.length));
	if (specifier.startsWith('.')) return normalize(join(dirname(file), specifier));
	return null;
}

const STATE_MODELS = 'state (models)';

/** A path as its file is named: a specifier says `.js` for a `.ts` file */
function asFile(path: string): string {
	return path.replace(/\.js$/, '.ts');
}

/** The files of `state` that hold a state object: its barrel, and the files the barrel exports from */
const STATE_OBJECT_FILES = new Set([
	'state/index.ts',
	...specifiers(readFileSync(`${LIB}/state/index.ts`, 'utf8'))
		.filter((specifier) => specifier.startsWith('.'))
		.map((specifier) => asFile(normalize(join('state', specifier))))
]);

/**
 * The layer of a path under src/lib: its directory, but every subdirectory of
 * `internals` is a layer, and `state` is two, whatever the topic a file is
 * filed under
 */
function layerOf(inLib: string): string {
	const [first, second] = inLib.split('/');
	if (first === 'internals' && second !== undefined) return `internals/${second}`;
	if (first === 'state') return STATE_OBJECT_FILES.has(asFile(inLib)) ? 'state' : STATE_MODELS;
	return first!;
}

/** The src/lib directory (or 'config') a specifier reaches from `file`, or null for a package */
function targetOf(file: string, specifier: string): string | null {
	const path = pathOf(file, specifier);
	if (path === null) return null;

	if (path.startsWith('src/config')) return 'config';
	if (!path.startsWith(`${LIB}/`)) return null;
	return layerOf(path.slice(LIB.length + 1));
}

interface Import {
	file: string;
	specifier: string;
	from: string;
	to: string;
}

const imports: Import[] = sources(LIB).flatMap((file) => {
	const from = layerOf(file.slice(LIB.length + 1));
	return specifiers(readFileSync(file, 'utf8')).flatMap((specifier): Import[] => {
		const to = targetOf(file, specifier);
		return to && to !== from ? [{ file, specifier, from, to }] : [];
	});
});

/** Each cycle in a table of directory -> directories it may import, as "a -> b -> a" */
function cyclesIn(table: Record<string, string[]>): string[] {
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
		for (const to of table[directory] ?? []) visit(to);
		visiting.pop();
		done.add(directory);
	};
	Object.keys(table).forEach(visit);

	return cycle.map((path) => path.join(' -> '));
}

/**
 * The same for the subdirectories of components, which the table above treats
 * as one layer: `ui` is the base every other one draws with, `display` shows
 * values, `layout` is the app shell and `stake` and `governance` are the
 * pages' own pieces, at the top. Components in the base reach nothing else.
 */
const COMPONENTS_MAY_IMPORT: Record<string, string[]> = {
	ui: [],
	display: ['ui'],
	banners: ['ui'],
	delegation: ['ui'],
	earn: ['ui'],
	loans: ['ui'],
	transactions: ['ui'],
	redemption: ['display', 'ui'],
	forms: ['delegation', 'display', 'ui'],
	layout: ['banners', 'transactions', 'ui'],
	stake: ['display', 'forms', 'layout', 'ui'],
	governance: ['display', 'layout', 'stake', 'ui']
};

const COMPONENTS = `${LIB}/components`;

/** The subdirectory of components a specifier reaches from `file`, or null for anything else */
function componentOf(file: string, specifier: string): string | null {
	const path = pathOf(file, specifier);
	if (!path?.startsWith(`${COMPONENTS}/`)) return null;
	return path.slice(COMPONENTS.length + 1).split('/')[0]!;
}

const componentImports: Import[] = sources(COMPONENTS).flatMap((file) => {
	const from = file.slice(COMPONENTS.length + 1).split('/')[0]!;
	return specifiers(readFileSync(file, 'utf8')).flatMap((specifier): Import[] => {
		const to = componentOf(file, specifier);
		return to && to !== from ? [{ file, specifier, from, to }] : [];
	});
});

describe('layers', () => {
	it('has an entry for every directory of src/lib', () => {
		const directories = readdirSync(LIB)
			.filter((name) => statSync(join(LIB, name)).isDirectory())
			.flatMap((name) => {
				// `internals` is nothing but its layers; `state` is two
				if (name === 'state') return [name, STATE_MODELS];
				if (name !== 'internals') return [name];
				return readdirSync(join(LIB, name))
					.filter((entry) => statSync(join(LIB, name, entry)).isDirectory())
					.map((entry) => `${name}/${entry}`);
			});

		expect(directories.sort()).toEqual(Object.keys(MAY_IMPORT).sort());
	});

	it('imports only what the directory may import', () => {
		const violations = imports
			.filter(({ from, to }) => to !== 'config' && !MAY_IMPORT[from]?.includes(to))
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
		expect(cyclesIn(MAY_IMPORT)).toEqual([]);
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

describe('component layers', () => {
	it('has an entry for every subdirectory of components', () => {
		const directories = readdirSync(COMPONENTS).filter((name) =>
			statSync(join(COMPONENTS, name)).isDirectory()
		);

		expect(directories.sort()).toEqual(Object.keys(COMPONENTS_MAY_IMPORT).sort());
	});

	it('imports only what the subdirectory may import', () => {
		const violations = componentImports
			.filter(({ from, to }) => !COMPONENTS_MAY_IMPORT[from]?.includes(to))
			.map(
				({ file, specifier, from }) =>
					`${file} imports ${specifier}, but components/${from} may import only: ${COMPONENTS_MAY_IMPORT[from]?.join(', ') || 'nothing'}`
			);

		expect(violations).toEqual([]);
	});

	it('allows nothing that no file imports', () => {
		const used = new Set(componentImports.map(({ from, to }) => `${from} -> ${to}`));
		const unused = Object.entries(COMPONENTS_MAY_IMPORT).flatMap(([from, targets]) =>
			targets.filter((to) => !used.has(`${from} -> ${to}`)).map((to) => `${from} -> ${to}`)
		);

		expect(unused).toEqual([]);
	});

	it('has a table with no cycle', () => {
		expect(cyclesIn(COMPONENTS_MAY_IMPORT)).toEqual([]);
	});

	// A base component that reached a state object or a helper would carry it into every page
	it('keeps components/ui free of the rest of src/lib and src/config', () => {
		const reaches = sources(`${COMPONENTS}/ui`).flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) => {
					const path = pathOf(file, specifier);
					return path !== null && !path.startsWith(`${COMPONENTS}/ui/`);
				})
				.map((specifier) => `${file} imports ${specifier}`)
		);

		expect(reaches).toEqual([]);
	});
});
