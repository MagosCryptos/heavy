import { describe, it, expect, afterEach, vi } from 'vitest';

/** The subgraph the client queries: the configured one, or a stored override */

const CONFIGURED = 'https://gateway.thegraph.com/api/test-key/subgraphs/id/BoldSubgraphId';
const OWN = 'https://gateway.thegraph.com/api/my-key/subgraphs/id/BoldSubgraphId';

// A query's text is the same whichever copy of the client is loaded
const { subgraphQuery } = await import('#lib/internals/graphql/query.js');
const COLLATERALS = subgraphQuery('Collaterals', '', 'collaterals { id }');
const ANY = subgraphQuery('Any', '', 'a');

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
	await graphQuery(COLLATERALS);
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
		await graphQuery(ANY);
		expect(subgraphHealth.isDown).toBe(false);
	});

	it('goes down, and the failure still reaches the caller', async () => {
		const { graphQuery, subgraphHealth } = await loadHealth(async () => {
			throw new Error('gateway timeout');
		}, order);

		await expect(graphQuery(ANY)).rejects.toThrow('gateway timeout');
		expect(subgraphHealth.isDown).toBe(true);
	});

	it('goes down on a failure that is not an Error', async () => {
		const { graphQuery, subgraphHealth } = await loadHealth(async () => {
			throw 'boom';
		}, order);

		await expect(graphQuery(ANY)).rejects.toBe('boom');
		expect(subgraphHealth.isDown).toBe(true);
	});

	it('comes back up on the next query that works', async () => {
		let fail = true;
		const { graphQuery, subgraphHealth } = await loadHealth(async () => {
			if (fail) throw new Error('down');
			return { ok: true };
		}, order);

		await expect(graphQuery(ANY)).rejects.toThrow();
		expect(subgraphHealth.isDown).toBe(true);
		fail = false;
		await graphQuery(ANY);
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

			await expect(graphQuery(ANY)).rejects.toThrow(message);
			expect(request).not.toHaveBeenCalled();
			expect(subgraphHealth.isDown).toBe(true);
		});
	});
});

/**
 * A query names the block the app's last transaction was mined in, so an
 * indexer that has not reached it refuses the query where it would have
 * answered from before the transaction. The layer asks again for up to a
 * block's time (requestTable.test.ts): here, what the client hands it.
 */
describe('the floor of a query', () => {
	// What the gateway answered a query whose floor no indexer had reached,
	// asked 2026-12-02 (the indexers' addresses shortened)
	const NOT_REACHED =
		'bad indexers: {0x0e91…00a0: Unavailable(missing block: 26540287, latest: 26539286), 0x7bb8…bf51: Unavailable(no status: indexer not available)}';

	async function load(
		request: (query: string, variables: Record<string, unknown>) => Promise<unknown>
	) {
		const { ClientError } = await import('graphql-request');
		const loaded = await loadHealth(request as () => Promise<unknown>);
		const { noteMinedBlock } = await import('#lib/web3state/testing.svelte.js');
		// The block time of the app's chain, which the layer asks again for
		const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
		// The error graphql-request throws for a response that holds errors
		const refusal = (message: string) =>
			new ClientError({ errors: [{ message }], status: 200, headers: new Headers() } as never, {
				query: ANY
			});
		const mined = (number: bigint) =>
			noteMinedBlock(1, {
				blockNumber: number,
				blockHash: `0x${number.toString(16).padStart(64, '0')}`
			});
		return { ...loaded, refusal, mined, blockTime: BLOCK_TIME_MS };
	}

	afterEach(() => {
		vi.useRealTimers();
	});

	it('names no block to be past while no transaction of the app has been mined', async () => {
		const request = vi.fn(async () => ({}));
		const { graphQuery } = await load(request);

		await graphQuery(ANY, { borrower: '0xaa' });

		expect(request.mock.calls).toEqual([[ANY, { borrower: '0xaa', floor: 0 }]]);
	});

	it('names the block the last transaction was mined in, beside what the reader passed', async () => {
		const request = vi.fn(async () => ({}));
		const { graphQuery, mined } = await load(request);
		mined(26_540_287n);

		await graphQuery(ANY, { borrower: '0xaa' });
		await graphQuery(COLLATERALS);

		expect(request.mock.calls).toEqual([
			[ANY, { borrower: '0xaa', floor: 26_540_287 }],
			[COLLATERALS, { floor: 26_540_287 }]
		]);
	});

	it.each([
		['the gateway, of indexers that lack the block', NOT_REACHED],
		[
			'a graph-node asked directly',
			'Failed to decode `block.number_gte` value: `subgraph QmX has only indexed up to block number 26539286 and data for block number 26540287 is therefore not yet available`'
		]
	])('reads the refusal of %s as a block not reached yet', async (_who, message) => {
		const { refusal } = await load(async () => ({}));
		const { subgraphBehind } = await import('#lib/internals/graphql/client.js');

		expect(subgraphBehind(refusal(message))).toBe(true);
	});

	it.each([
		[
			'a gateway with no indexer to ask',
			'bad indexers: {0x7bb8…bf51: Unavailable(no status: indexer not available)}'
		],
		['a query the schema refuses', 'Type `Query` has no field `trovez`'],
		['a timeout', 'The operation was aborted due to timeout']
	])('reads %s as a failure', async (_what, message) => {
		const { refusal } = await load(async () => ({}));
		const { subgraphBehind } = await import('#lib/internals/graphql/client.js');

		expect(subgraphBehind(refusal(message))).toBe(false);
		expect(subgraphBehind(new Error(message))).toBe(false);
		// What is thrown and is no Error says nothing of a block
		expect(subgraphBehind('missing block: 1')).toBe(false);
		expect(subgraphBehind(null)).toBe(false);
	});

	it('has the query asked again while the indexers lack the block, and reports no outage', async () => {
		vi.useFakeTimers();
		let refuse!: Error;
		let behind = true;
		const request = vi.fn(async () => {
			if (behind) throw refuse;
			return { troves: [] };
		});
		const { graphQuery, subgraphHealth, refusal, mined } = await load(request);
		refuse = refusal(NOT_REACHED);
		mined(26_540_287n);

		const asked = graphQuery(ANY);
		await vi.advanceTimersByTimeAsync(2_500);
		expect(request).toHaveBeenCalledTimes(3);
		expect(subgraphHealth.isDown).toBe(false);

		behind = false;
		await vi.advanceTimersByTimeAsync(500);
		await expect(asked).resolves.toEqual({ troves: [] });
		expect(request).toHaveBeenCalledTimes(4);
		expect(subgraphHealth.isDown).toBe(false);
	});

	it('reports the subgraph down, and fails, when the indexers still lack the block a block later', async () => {
		vi.useFakeTimers();
		let refuse!: Error;
		const request = vi.fn(async () => {
			throw refuse;
		});
		const { graphQuery, subgraphHealth, refusal, mined, blockTime } = await load(request);
		refuse = refusal(NOT_REACHED);
		mined(26_540_287n);

		const asked = graphQuery(ANY);
		const failed = expect(asked).rejects.toBe(refuse);
		await vi.advanceTimersByTimeAsync(blockTime - 1);
		expect(subgraphHealth.isDown).toBe(false);
		await vi.advanceTimersByTimeAsync(1);

		await failed;
		expect(subgraphHealth.isDown).toBe(true);
	});
});
