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
	const { graphQuery } = await import('#lib/graphql/client.js');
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
