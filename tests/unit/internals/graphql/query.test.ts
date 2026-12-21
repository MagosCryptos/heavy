import { describe, it, expect } from 'vitest';
import { parse } from 'graphql';
import { subgraphQuery } from '#lib/internals/graphql/query.js';

/**
 * Every query of the subgraph names the block its answer must not be from
 * before: it is written by `subgraphQuery`, which `graphQuery` alone takes
 * (a query written by hand fails `bun run check`), and which puts the floor
 * in it.
 */

describe('subgraphQuery', () => {
	it("declares the floor beside the query's own variables, and names it on _meta", () => {
		expect(
			subgraphQuery(
				'Troves',
				'$borrower: String!',
				'\ttroves(where: { borrower: $borrower }) { id }'
			)
		).toBe(`query Troves($borrower: String!, $floor: Int!) {
	_meta(block: { number_gte: $floor }) {
		block {
			number
		}
	}
	troves(where: { borrower: $borrower }) { id }
}`);
	});

	it('declares the floor alone for a query with no variables', () => {
		expect(subgraphQuery('Collaterals', '', 'collaterals { id }')).toContain(
			'query Collaterals($floor: Int!) {'
		);
	});
});

// Found by walking the directory, so a query added to it is covered without
// being listed here
describe('the queries of the app', () => {
	const modules = import.meta.glob<Record<string, unknown>>(
		'/src/lib/internals/graphql/queries/*.ts',
		{ eager: true }
	);
	const queries: [string, string][] = [];
	for (const [file, module] of Object.entries(modules)) {
		for (const [name, value] of Object.entries(module)) {
			// What a module exports beside its queries is a number (a page size)
			if (typeof value === 'string') queries.push([`${file.split('/').at(-1)}: ${name}`, value]);
		}
	}

	it('are all found', () => {
		expect(queries.length).toBeGreaterThanOrEqual(5);
	});

	it.each(queries)('%s declares the floor and names it on _meta', (_name, query) => {
		expect(query).toMatch(/^query \w+\((?:[^)]+, )?\$floor: Int!\) \{/);
		expect(query).toContain('_meta(block: { number_gte: $floor })');
		// Once: a second _meta would be a second floor
		expect(query.split('_meta(').length).toBe(2);
	});

	// The Graph hands back 100 rows of a list that names no `first`, and nothing
	// says that there were more. One asked for by its `id` is no list
	it.each(queries)('%s says how many rows of a list it takes', (_name, query) => {
		const unbounded = parse(query).definitions.flatMap((definition) =>
			definition.kind !== 'OperationDefinition'
				? []
				: definition.selectionSet.selections.flatMap((field) => {
						if (field.kind !== 'Field' || field.name.value === '_meta') return [];
						const named = field.arguments?.map((argument) => argument.name.value) ?? [];
						return named.includes('first') || named.includes('id') ? [] : [field.name.value];
					})
		);
		expect(unbounded).toEqual([]);
	});
});
