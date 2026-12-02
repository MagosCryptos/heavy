import { describe, it, expect, vi, beforeEach } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';

/**
 * A subgraph query is answered by the query and its variables: two readers
 * that ask the same within the block (the loans state object and the account page,
 * for one borrower) are answered by one request, and nobody names a key for it.
 */

const request = vi.hoisted(() => vi.fn());
vi.mock('graphql-request', async (importOriginal) => ({
	...(await importOriginal<typeof import('graphql-request')>()),
	GraphQLClient: class {
		request = request;
	}
}));

const { graphQuery } = await import('#lib/internals/graphql/client.js');
const { subgraphQuery } = await import('#lib/internals/graphql/query.js');

const TROVES = subgraphQuery(
	'Troves',
	'$borrower: String!',
	'troves(where: { borrower: $borrower }) { id }'
);
const BRACKETS = subgraphQuery('Brackets', '', 'interestRateBrackets { rate }');
const COLLATERALS = subgraphQuery('Collaterals', '', 'collaterals { id }');

describe('subgraph queries, answered by the query', () => {
	beforeEach(() => {
		request.mockReset().mockImplementation(async (_query, variables) => ({ asked: variables }));
	});

	it('sends a query once for whoever asks it within the block, with the same variables', async () => {
		const [stateObject, page] = await Promise.all([
			graphQuery(TROVES, { borrower: '0xaa' }),
			graphQuery(TROVES, { borrower: '0xaa' })
		]);

		expect(request).toHaveBeenCalledTimes(1);
		expect(stateObject).toEqual({ asked: { borrower: '0xaa', floor: 0 } });
		expect(page).toBe(stateObject);
	});

	it('sends it again for other variables, and another query apart', async () => {
		await graphQuery(TROVES, { borrower: '0xaa' });
		await graphQuery(TROVES, { borrower: '0xbb' });
		await graphQuery(BRACKETS);
		await graphQuery(BRACKETS);
		// Another query with no variables either
		await graphQuery(COLLATERALS);

		expect(request).toHaveBeenCalledTimes(4);
	});

	it('asks again a block later', async () => {
		await graphQuery(BRACKETS);
		await aBlockLater();
		await graphQuery(BRACKETS);

		expect(request).toHaveBeenCalledTimes(2);
	});

	it('shares no failure: the next to ask sends the query again', async () => {
		request.mockRejectedValueOnce(new Error('gateway down'));

		await expect(graphQuery(BRACKETS)).rejects.toThrow('gateway down');
		await expect(graphQuery(BRACKETS)).resolves.toEqual({ asked: { floor: 0 } });
	});
});
