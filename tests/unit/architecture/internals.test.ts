import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources, specifiers } from './sources';

/**
 * `src/lib/internals/` holds how the app talks to the world: the contract
 * ABIs, the subgraph's queries, the chain and the wallet. A page or a
 * component never imports from it: it gets data from a store, a model or a
 * flow. So swapping a data source, or adding a fallback, is invisible above
 * the stores, and a page's test mocks a store, not a reader. A new need for
 * something in `internals/` is a new store or model method, not an import.
 *
 * One exception, and a temporary one: the files of `internals/protocol`, which
 * pages imported when they were `lib/protocol/` and `lib/chain/`. They are
 * named here, nothing else can join them, and each leaves the list when the
 * split into internals and facade makes it a store, model or flow method.
 */

const INTERNALS = 'src/lib/internals';

const INTERIM = [
	'ccr',
	'constants',
	'deployment',
	'environment',
	'explorer',
	'feeRules',
	'governanceStatus',
	'legacyClosing',
	'leverage',
	'redemptionQuote',
	'redemptionSimulation',
	'risk',
	'stabilityPool',
	'troveStatus',
	'urgentRedemption',
	'votingPower'
].map((name) => `${INTERNALS}/protocol/${name}.ts`);

/** The file inside internals that `specifier`, written in `file`, reaches, or null */
function internalsTarget(file: string, specifier: string): string | null {
	const path = specifier.startsWith('#lib/')
		? join('src/lib', specifier.slice('#lib/'.length))
		: specifier.startsWith('.')
			? normalize(join(dirname(file), specifier))
			: null;
	if (path === null) return null;
	if (path !== INTERNALS && !path.startsWith(`${INTERNALS}/`)) return null;
	return path.replace(/\.js$/, '.ts');
}

/** Every import of internals from a route or a component, as file and the file it reaches */
const pageImports = [...sources('src/routes'), ...sources('src/lib/components')].flatMap((file) =>
	specifiers(readFileSync(file, 'utf8')).flatMap((specifier) => {
		const target = internalsTarget(file, specifier);
		return target ? [{ file, specifier, target }] : [];
	})
);

describe('lib/internals', () => {
	it('is imported by no route and no component, bar the interim list', () => {
		const violations = pageImports
			.filter(({ target }) => !INTERIM.includes(target))
			.map(({ file, specifier }) => `${file} imports ${specifier}`);

		expect(violations).toEqual([]);
	});

	// An entry nothing imports any more is a door left open
	it('keeps the interim list to files a page still imports', () => {
		const imported = new Set(pageImports.map(({ target }) => target));

		expect(INTERIM.filter((target) => !imported.has(target))).toEqual([]);
	});
});
