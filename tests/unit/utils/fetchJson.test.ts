import { describe, it, expect, afterEach, vi } from 'vitest';
import { expectArray, expectRecord, fetchJson } from '#lib/utils/fetchJson.js';

/** A fetch that never answers, and rejects when its signal aborts */
function hangingFetch() {
	return vi.fn(
		(_url: string, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
			})
	);
}

describe('fetchJson', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.doUnmock('#lib/utils/timing.js');
	});

	// A hung request left its loading state up for good
	it('gives up on a request that doesn’t answer in time', async () => {
		vi.resetModules();
		vi.doMock('#lib/utils/timing.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/utils/timing.js')>()),
			NETWORK_TIMEOUT_MS: 20
		}));
		vi.stubGlobal('fetch', hangingFetch());
		const { fetchJson } = await import('#lib/utils/fetchJson.js');

		await expect(fetchJson('https://api.example/x.json')).rejects.toMatchObject({
			name: 'TimeoutError'
		});
	});

	// The state object copies parsed whatever came back, a 404 page included
	it('fails on an HTTP error without parsing the body', async () => {
		const json = vi.fn();
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503, json }));

		await expect(fetchJson('https://api.example/x.json')).rejects.toThrow('HTTP 503');
		expect(json).not.toHaveBeenCalled();
	});

	it('fails on a body its validate hook rejects', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ['a'] })
		);

		await expect(
			fetchJson('https://api.example/x.json', { validate: expectRecord })
		).rejects.toThrow('Expected a JSON object');
	});

	it('returns the parsed body', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [1, 2] })
		);

		await expect(
			fetchJson('https://api.example/x.json', { validate: expectArray })
		).resolves.toEqual([1, 2]);
	});
});

describe('graphQuery', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.doUnmock('#lib/utils/timing.js');
		vi.resetModules();
	});

	// The subgraph client had no timeout either
	it('gives up on a subgraph request that doesn’t answer in time', async () => {
		vi.resetModules();
		vi.doMock('$app/env/public', async (importOriginal) => ({
			...(await importOriginal<typeof import('$app/env/public')>()),
			PUBLIC_SUBGRAPH_URL: 'https://gateway.example/subgraph'
		}));
		vi.doMock('#lib/utils/timing.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/utils/timing.js')>()),
			NETWORK_TIMEOUT_MS: 20
		}));
		vi.stubGlobal('fetch', hangingFetch());
		const { graphQuery } = await import('#lib/internals/graphql/client.js');
		const { subgraphQuery } = await import('#lib/internals/graphql/query.js');

		await expect(
			graphQuery(subgraphQuery('Collaterals', '', 'collaterals { id }'))
		).rejects.toMatchObject({
			name: 'TimeoutError'
		});
	});
});
