import { describe, it, expect, afterEach, vi } from 'vitest';

/** The subgraph the client queries: the configured one, or a stored override */

const CONFIGURED = 'https://gateway.thegraph.com/api/test-key/subgraphs/id/BoldSubgraphId';
const OWN = 'https://gateway.thegraph.com/api/my-key/subgraphs/id/BoldSubgraphId';

async function queriedUrl() {
	vi.resetModules();
	const requested: string[] = [];
	vi.doMock('graphql-request', () => ({
		GraphQLClient: class {
			url: string;
			constructor(url: string) {
				this.url = url;
			}
			async request() {
				requested.push(this.url);
				return { collaterals: [] };
			}
		}
	}));
	const { graphQuery } = await import('#lib/internals/graphql/client.js');
	await graphQuery('{ collaterals { id } }');
	return requested[0];
}

afterEach(() => {
	localStorage.clear();
	vi.doUnmock('graphql-request');
	vi.resetModules();
});

describe('graphQuery', () => {
	it('queries the configured subgraph', async () => {
		expect(await queriedUrl()).toBe(CONFIGURED);
	});

	it('queries a stored subgraph override with the same id and another key', async () => {
		localStorage.setItem('heavy:subgraph-override', OWN);
		expect(await queriedUrl()).toBe(OWN);
	});

	it('ignores a stored override on another host', async () => {
		localStorage.setItem('heavy:subgraph-override', 'https://subgraph.attacker.example/bold');
		expect(await queriedUrl()).toBe(CONFIGURED);
	});

	// The gateway serves anyone's subgraph; a stored URL for another id is a
	// different dataset
	it('ignores a stored override for another subgraph on the same gateway', async () => {
		localStorage.setItem(
			'heavy:subgraph-override',
			'https://gateway.thegraph.com/api/my-key/subgraphs/id/AnotherSubgraphId'
		);
		expect(await queriedUrl()).toBe(CONFIGURED);
	});
});

/**
 * What the health state object shows after the client's queries: the subgraph-down
 * banner reads it. The client and the state object are separate modules, and either
 * may load first (a route that queries on mount, or the layout that imports
 * the state objects), so both orders are covered.
 */

async function loadHealth(
	request: () => Promise<unknown>,
	order: 'client first' | 'state object first' = 'state object first',
	subgraphUrl?: string
) {
	vi.resetModules();
	vi.doMock('graphql-request', () => ({
		GraphQLClient: class {
			request = request;
		}
	}));
	if (subgraphUrl !== undefined) {
		vi.doMock('$app/env/public', async (importOriginal) => ({
			...(await importOriginal<typeof import('$app/env/public')>()),
			PUBLIC_SUBGRAPH_URL: subgraphUrl
		}));
	}
	if (order === 'state object first') await import('#lib/state/sources/subgraphHealth.svelte.js');
	const { graphQuery } = await import('#lib/internals/graphql/client.js');
	const { subgraphHealth } = await import('#lib/state/sources/subgraphHealth.svelte.js');
	return { graphQuery, subgraphHealth };
}

describe.each(['state object first', 'client first'] as const)('subgraph health (%s)', (order) => {
	afterEach(() => {
		vi.doUnmock('$app/env/public');
	});

	it('is healthy until a query fails', async () => {
		const { graphQuery, subgraphHealth } = await loadHealth(async () => ({}), order);

		expect(subgraphHealth.isDown).toBe(false);
		await graphQuery('{ a }');
		expect(subgraphHealth.isDown).toBe(false);
	});

	it('goes down, and the failure still reaches the caller', async () => {
		const { graphQuery, subgraphHealth } = await loadHealth(async () => {
			throw new Error('gateway timeout');
		}, order);

		await expect(graphQuery('{ a }')).rejects.toThrow('gateway timeout');
		expect(subgraphHealth.isDown).toBe(true);
	});

	it('goes down on a failure that is not an Error', async () => {
		const { graphQuery, subgraphHealth } = await loadHealth(async () => {
			throw 'boom';
		}, order);

		await expect(graphQuery('{ a }')).rejects.toBe('boom');
		expect(subgraphHealth.isDown).toBe(true);
	});

	it('comes back up on the next query that works', async () => {
		let fail = true;
		const { graphQuery, subgraphHealth } = await loadHealth(async () => {
			if (fail) throw new Error('down');
			return { ok: true };
		}, order);

		await expect(graphQuery('{ a }')).rejects.toThrow();
		expect(subgraphHealth.isDown).toBe(true);
		fail = false;
		await graphQuery('{ a }');
		expect(subgraphHealth.isDown).toBe(false);
	});

	describe('without PUBLIC_SUBGRAPH_URL', () => {
		const message =
			'Subgraph not configured: set PUBLIC_SUBGRAPH_URL to a keyed gateway URL (see .env.example)';

		it('says so as soon as the app boots, before any query', async () => {
			const { subgraphHealth } = await loadHealth(async () => ({}), order, '');

			expect(subgraphHealth.isDown).toBe(true);
		});

		it('refuses a query without sending it', async () => {
			const request = vi.fn(async () => ({}));
			const { graphQuery, subgraphHealth } = await loadHealth(request, order, '');

			await expect(graphQuery('{ a }')).rejects.toThrow(message);
			expect(request).not.toHaveBeenCalled();
			expect(subgraphHealth.isDown).toBe(true);
		});
	});
});
