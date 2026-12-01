import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources, specifiers } from './sources';

/**
 * `src/lib/internals/` holds how the app talks to the world: the contract
 * ABIs, the subgraph's queries, the chain and the wallet, and the protocol's
 * rules. A page or a component never imports from it: it gets data from a
 * state object, a model or a flow, and the few facts about the deployment it
 * may read are in `src/lib/state/models/facts/` (`deployment.ts`, `explorer.ts`,
 * `environment.ts`). So swapping a data source, or adding a fallback, is
 * invisible above the state objects, and a page's test mocks a state object,
 * not a reader. No exceptions: a new need for something in `internals/` is a
 * new state object or model method, not an import.
 */

const INTERNALS = 'src/lib/internals';

/** Whether `specifier`, written in `file`, reaches into internals */
function reachesInternals(file: string, specifier: string): boolean {
	const path = specifier.startsWith('#lib/')
		? join('src/lib', specifier.slice('#lib/'.length))
		: specifier.startsWith('.')
			? normalize(join(dirname(file), specifier))
			: null;
	return path !== null && (path === INTERNALS || path.startsWith(`${INTERNALS}/`));
}

describe('lib/internals', () => {
	it('is imported by no route and no component', () => {
		const violations = [...sources('src/routes'), ...sources('src/lib/components')].flatMap(
			(file) =>
				specifiers(readFileSync(file, 'utf8'))
					.filter((specifier) => reachesInternals(file, specifier))
					.map((specifier) => `${file} imports ${specifier}`)
		);

		expect(violations).toEqual([]);
	});
});
