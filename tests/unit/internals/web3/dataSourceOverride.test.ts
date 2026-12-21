import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	checkRpcUrl,
	checkStoredRpc,
	checkSubgraphUrl,
	dropRpcOverride,
	MAX_STORED_RPC_LAG_S,
	readRpcOverride,
	readSubgraphOverride,
	takeDroppedRpcReason,
	verifyRpc,
	verifySubgraph,
	writeDataSources
} from '#lib/internals/web3/dataSourceOverride.js';

// The test env's subgraph: https://gateway.thegraph.com/api/test-key/subgraphs/id/BoldSubgraphId
const OWN_SUBGRAPH = 'https://gateway.thegraph.com/api/my-key/subgraphs/id/BoldSubgraphId';

const ACCEPTED_RPCS = [
	'https://ethereum-rpc.publicnode.com',
	'https://eth.drpc.org',
	'https://mainnet.gateway.tenderly.co/KEY',
	'https://eth-mainnet.g.alchemy.com/v2/KEY',
	'https://mainnet.infura.io/v3/KEY',
	'https://example-name.quiknode.pro/KEY/'
];

describe('checkRpcUrl', () => {
	it.each(ACCEPTED_RPCS)('accepts %s', (url) => {
		expect(checkRpcUrl(url)).toEqual({ ok: true, url: new URL(url).href });
	});

	it.each([
		['http://eth.drpc.org', 'Enter an https:// URL.'],
		['javascript:alert(1)', 'Enter an https:// URL.'],
		['eth.drpc.org', 'Enter an https:// URL.'],
		['https://user:secret@eth.drpc.org', 'Leave the user name and password out of the URL.'],
		['https://eth.drpc.org:8545', 'Use the provider’s URL without a port.'],
		['https://rpc.attacker.example', 'This app can’t reach that host.'],
		// Both answer eth_chainId, and neither serves the reads the app makes:
		// Flashbots refuses eth_call, and Cloudflare's gateway errors on
		// eth_blockNumber, eth_call and eth_getBalance (checked live 2026-10-14)
		['https://rpc.flashbots.net/fast', 'This app can’t reach that host.'],
		['https://cloudflare-eth.com', 'This app can’t reach that host.'],
		// A wildcard covers subdomains only, as in a CSP
		['https://g.alchemy.com/v2/KEY', 'This app can’t reach that host.'],
		['https://eth-mainnet.g.alchemy.com.attacker.example', 'This app can’t reach that host.'],
		['https://attackerg.alchemy.com', 'This app can’t reach that host.']
	])('refuses %s', (url, error) => {
		const result = checkRpcUrl(url);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.error).toContain(error);
	});
});

describe('checkSubgraphUrl', () => {
	it('accepts the configured subgraph with the user’s own key', () => {
		expect(checkSubgraphUrl(` ${OWN_SUBGRAPH} `)).toEqual({ ok: true, url: OWN_SUBGRAPH });
	});

	it.each([
		['a trailing slash', `${OWN_SUBGRAPH}/`],
		['no key in the path', 'https://gateway.thegraph.com/api/subgraphs/id/BoldSubgraphId']
	])('accepts the configured subgraph with %s', (_name, url) => {
		expect(checkSubgraphUrl(url).ok).toBe(true);
	});

	it.each([
		['https://subgraph.attacker.example/bold', 'has to be on https://gateway.thegraph.com'],
		['http://gateway.thegraph.com/api/k/subgraphs/id/BoldSubgraphId', 'Enter an https:// URL.'],
		['https://gateway.thegraph.com:8443/api/k/subgraphs/id/BoldSubgraphId', 'has to be on']
	])('refuses %s', (url, error) => {
		const result = checkSubgraphUrl(url);
		expect(!result.ok && result.error).toContain(error);
	});

	// The gateway serves every published subgraph: the origin alone let a
	// hostile copy that lists other troves, delegates and rates be saved
	it.each([
		['another subgraph id', 'https://gateway.thegraph.com/api/my-key/subgraphs/id/AnotherId'],
		[
			'a deployment of that name',
			'https://gateway.thegraph.com/api/k/deployments/id/BoldSubgraphId'
		],
		['the id as a key', 'https://gateway.thegraph.com/api/BoldSubgraphId/subgraphs/id/AnotherId'],
		['a longer id', 'https://gateway.thegraph.com/api/k/subgraphs/id/BoldSubgraphIdX'],
		['a path after the id', 'https://gateway.thegraph.com/api/k/subgraphs/id/BoldSubgraphId/more'],
		['no id at all', 'https://gateway.thegraph.com/api/my-key'],
		// Dot segments resolve before the check
		['a dot segment', 'https://gateway.thegraph.com/api/k/subgraphs/id/BoldSubgraphId/../AnotherId']
	])('refuses %s on the configured origin', (_name, url) => {
		const result = checkSubgraphUrl(url);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.error).toContain('different subgraph');
	});

	it('pins the whole path of a URL that has no key to change', async () => {
		vi.resetModules();
		vi.doMock('$app/env/public', async (importOriginal) => ({
			...(await importOriginal<Record<string, string>>()),
			PUBLIC_SUBGRAPH_URL: 'https://api.studio.thegraph.com/query/42403/bold/version/latest'
		}));
		try {
			const m = await import('#lib/internals/web3/dataSourceOverride.js');
			expect(
				m.checkSubgraphUrl('https://api.studio.thegraph.com/query/42403/bold/version/latest').ok
			).toBe(true);
			expect(
				m.checkSubgraphUrl('https://api.studio.thegraph.com/query/1/bold-mine/version/latest').ok
			).toBe(false);
		} finally {
			vi.doUnmock('$app/env/public');
			vi.resetModules();
		}
	});
});

describe('with PUBLIC_DATA_SOURCES_ANY_HOST', () => {
	afterEach(() => {
		vi.doUnmock('$app/env/public');
		vi.resetModules();
	});

	it('takes any https host for both, and still not http', async () => {
		vi.resetModules();
		vi.doMock('$app/env/public', async (importOriginal) => ({
			...(await importOriginal<Record<string, string>>()),
			PUBLIC_DATA_SOURCES_ANY_HOST: 'true'
		}));
		const m = await import('#lib/internals/web3/dataSourceOverride.js');

		expect(m.checkRpcUrl('https://node.example.org:8545/rpc').ok).toBe(true);
		expect(m.checkSubgraphUrl('https://graph.example.org/subgraphs/bold').ok).toBe(true);
		expect(m.checkRpcUrl('http://node.example.org').ok).toBe(false);
	});
});

describe('verifyRpc and verifySubgraph', () => {
	let fetchMock: ReturnType<typeof vi.fn>;
	const answer = (body: unknown, status = 200) =>
		fetchMock.mockResolvedValue({ ok: status < 400, status, json: async () => body });
	// An RPC that serves the reads: the chain id, a block number, and the echo
	// of the identity precompile
	const SERVES: Record<string, unknown> = {
		eth_chainId: '0x1',
		eth_blockNumber: '0x18f9a89',
		eth_call: '0x1234'
	};
	const answerEach = (results: Record<string, unknown>, failing: Record<string, unknown> = {}) =>
		fetchMock.mockImplementation(async (_url: string, init: { body: string }) => {
			const { method } = JSON.parse(init.body);
			const body =
				method in failing ? failing[method] : { jsonrpc: '2.0', id: 1, result: results[method] };
			return { ok: true, status: 200, json: async () => body };
		});

	beforeEach(() => {
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('asks the RPC for its chain id, and accepts this chain', async () => {
		answerEach(SERVES);

		expect(await verifyRpc('https://eth.drpc.org/', 1)).toBeNull();
		const [url, init] = fetchMock.mock.calls[0]!;
		expect(url).toBe('https://eth.drpc.org/');
		expect(JSON.parse(init.body)).toMatchObject({ method: 'eth_chainId' });
	});

	// Flashbots' RPC and Cloudflare's gateway both answer eth_chainId and
	// were on the list, so a user could save one and every read then failed
	// (only the WalletConnect fallback, when there is a project id, kept the
	// app going)
	it('also asks for a block number, and for a contract call it can check', async () => {
		answerEach(SERVES);

		await verifyRpc('https://eth.drpc.org/', 1);

		const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
		expect(requests.map((r) => r.method)).toEqual(['eth_chainId', 'eth_blockNumber', 'eth_call']);
		// The identity precompile returns its input, on every chain
		expect(requests[2].params).toEqual([
			{ to: '0x0000000000000000000000000000000000000004', data: '0x1234' },
			'latest'
		]);
	});

	it.each([
		[
			'refuses eth_call (Flashbots)',
			{ eth_call: { error: { code: -32601, message: 'rpc method is not whitelisted' } } }
		],
		[
			'errors on eth_call (Cloudflare)',
			{ eth_call: { error: { code: -32603, message: 'Internal error' } } }
		],
		['gives no block number (Cloudflare)', { eth_blockNumber: { error: { code: -32046 } } }],
		['answers a call with something else', { eth_call: { jsonrpc: '2.0', id: 1, result: '0x' } }]
	])('refuses an RPC that serves the chain id but %s', async (_name, failing) => {
		answerEach(SERVES, failing);

		expect(await verifyRpc('https://eth.drpc.org/', 1)).toBe(
			'That RPC answers, but not the reads this app makes (eth_blockNumber and eth_call). Use another provider.'
		);
	});

	it('refuses an RPC whose reads fail at the HTTP level', async () => {
		fetchMock.mockImplementation(async (_url: string, init: { body: string }) => {
			const { method } = JSON.parse(init.body);
			return method === 'eth_chainId'
				? { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x1' }) }
				: { ok: false, status: 403, json: async () => ({}) };
		});

		expect(await verifyRpc('https://eth.drpc.org/', 1)).toContain('not the reads this app makes');
	});

	// Upstream saves an RPC for another chain, and every read then goes wrong
	it('refuses an RPC for another chain', async () => {
		answer({ jsonrpc: '2.0', id: 1, result: '0xaa36a7' });
		expect(await verifyRpc('https://eth.drpc.org/', 1)).toBe(
			'That RPC serves chain 11155111, not chain 1.'
		);
	});

	it.each([
		[() => answer({}, 403), 'That RPC didn’t answer. Check the URL and its key.'],
		[() => fetchMock.mockRejectedValue(new TypeError('blocked')), 'That RPC didn’t answer.'],
		[() => answer({ error: { code: -32601 } }), 'That URL doesn’t answer like an Ethereum RPC.']
	])('refuses an RPC that fails (%#)', async (setUp, message) => {
		setUp();
		expect(await verifyRpc('https://eth.drpc.org/', 1)).toContain(message);
	});

	it('accepts a subgraph that answers like BOLD’s, and refuses one that doesn’t', async () => {
		answer({ data: { collaterals: [{ id: '0' }] } });
		expect(await verifySubgraph(OWN_SUBGRAPH)).toBeNull();

		answer({ errors: [{ message: 'Type `Query` has no field `collaterals`' }] });
		expect(await verifySubgraph(OWN_SUBGRAPH)).toBe(
			'That URL doesn’t answer like the BOLD subgraph.'
		);

		answer({}, 401);
		expect(await verifySubgraph(OWN_SUBGRAPH)).toContain('didn’t answer');
	});
});

describe('stored overrides', () => {
	afterEach(() => {
		localStorage.clear();
		history.replaceState(null, '', '/');
	});

	it('keeps and clears both', () => {
		writeDataSources({ rpc: 'https://eth.drpc.org/', subgraph: OWN_SUBGRAPH });
		expect(readRpcOverride()).toBe('https://eth.drpc.org/');
		expect(readSubgraphOverride()).toBe(OWN_SUBGRAPH);

		writeDataSources({ rpc: null, subgraph: null });
		expect(readRpcOverride()).toBeNull();
		expect(readSubgraphOverride()).toBeNull();
	});

	// Set by hand, or saved under a build that allowed more
	it('ignores a stored value this build doesn’t allow', () => {
		localStorage.setItem('heavy:rpc-override', 'https://rpc.attacker.example/');
		localStorage.setItem('heavy:subgraph-override', 'https://subgraph.attacker.example/');
		expect(readRpcOverride()).toBeNull();
		expect(readSubgraphOverride()).toBeNull();
	});
});

// Every site a path gateway serves shares one origin, so another one can write
// the keys this app reads
describe('stored overrides on a shared gateway path', () => {
	beforeEach(() => {
		writeDataSources({ rpc: 'https://eth.drpc.org/', subgraph: OWN_SUBGRAPH });
	});

	afterEach(() => {
		localStorage.clear();
		history.replaceState(null, '', '/');
	});

	it.each(['/ipfs/bafytest/', '/ipfs/bafytest/earn/', '/ipns/heavy.example/'])(
		'ignores both at %s',
		(path) => {
			history.replaceState(null, '', path);
			expect(readRpcOverride()).toBeNull();
			expect(readSubgraphOverride()).toBeNull();
		}
	);

	it.each(['/', '/earn/', '/ipfsx/bafytest/'])('uses both at %s', (path) => {
		history.replaceState(null, '', path);
		expect(readRpcOverride()).toBe('https://eth.drpc.org/');
		expect(readSubgraphOverride()).toBe(OWN_SUBGRAPH);
	});
});

describe('checkStoredRpc', () => {
	const STORED = 'https://eth.drpc.org/';
	const BUILD = 'https://ethereum-rpc.publicnode.com';
	// The time of the block the build's own RPC has as its latest
	const LATEST_S = 1_800_000_000;
	const blockAt = (seconds: number) => ({ timestamp: `0x${seconds.toString(16)}` });
	const blockBehind = (seconds: number) => blockAt(LATEST_S - seconds);
	let fetchMock: ReturnType<typeof vi.fn>;
	/** What the stored RPC says of its chain and its latest block, beside the build's */
	const serve = (chainId: string | undefined, block: unknown, builds: unknown = blockBehind(0)) =>
		fetchMock.mockImplementation(async (url: string, init: { body: string }) => {
			if (url === BUILD && builds === 'offline') throw new TypeError('offline');
			const { method } = JSON.parse(init.body);
			const result = method === 'eth_chainId' ? chainId : url === BUILD ? builds : block;
			return { ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) };
		});

	beforeEach(() => {
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("accepts an RPC for this chain whose latest block is about the build's own", async () => {
		serve('0x1', blockBehind(12));
		expect(await checkStoredRpc(STORED, 1, BUILD)).toBeNull();

		const requests = fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body)]);
		expect(requests.map(([url, r]) => [url, r.method, r.params])).toEqual([
			[STORED, 'eth_chainId', []],
			[STORED, 'eth_getBlockByNumber', ['latest', false]],
			[BUILD, 'eth_getBlockByNumber', ['latest', false]]
		]);
	});

	// *.infura.io and *.g.alchemy.com serve Sepolia too, and the health check
	// only asks for a block number
	it('refuses an RPC for another chain', async () => {
		serve('0xaa36a7', blockBehind(12));
		expect(await checkStoredRpc('https://sepolia.infura.io/', 1, BUILD)).toBe(
			'It serves chain 11155111, not chain 1.'
		);
	});

	it('refuses an RPC whose latest block is far behind, and accepts one just inside the limit', async () => {
		serve('0x1', blockBehind(3 * 3600));
		expect(await checkStoredRpc(STORED, 1, BUILD)).toBe(
			'Its latest block is 180 minutes behind the chain.'
		);

		serve('0x1', blockBehind(MAX_STORED_RPC_LAG_S));
		expect(await checkStoredRpc(STORED, 1, BUILD)).toBeNull();
		serve('0x1', blockBehind(MAX_STORED_RPC_LAG_S + 1));
		expect(await checkStoredRpc(STORED, 1, BUILD)).not.toBeNull();
	});

	// Judged by the device's clock, one 45 minutes ahead had a healthy RPC
	// removed at every load, with a false reason, and one behind let a frozen
	// RPC pass
	it.each([
		['ahead', 45 * 60],
		['behind', -45 * 60]
	])("does not go by a device's clock that is 45 minutes %s", async (_which, seconds) => {
		vi.useFakeTimers({ toFake: ['Date'], now: (LATEST_S + seconds) * 1000 });
		try {
			serve('0x1', blockBehind(6));
			expect(await checkStoredRpc(STORED, 1, BUILD)).toBeNull();
			serve('0x1', blockBehind(70 * 60));
			expect(await checkStoredRpc(STORED, 1, BUILD)).toBe(
				'Its latest block is 70 minutes behind the chain.'
			);
		} finally {
			vi.useRealTimers();
		}
	});

	// Nothing definite is known of it then
	it.each([
		['gives no block', null],
		['does not answer', 'offline']
	])("keeps an RPC the build's own can't be compared with: it %s", async (_name, builds) => {
		serve('0x1', blockBehind(3 * 3600), builds);
		expect(await checkStoredRpc(STORED, 1, BUILD)).toBeNull();
	});

	// The RPC-down banner is for these; a flaky connection must not erase the setting
	it.each([
		['does not answer', () => fetchMock.mockRejectedValue(new TypeError('offline'))],
		['answers HTTP 503', () => fetchMock.mockResolvedValue({ ok: false, status: 503 })],
		['gives no chain id', () => serve(undefined, blockBehind(12))],
		['gives no block', () => serve('0x1', null)],
		['gives a block without a timestamp', () => serve('0x1', {})]
	])('leaves an RPC that %s to the RPC-down banner', async (_name, setUp) => {
		setUp();
		expect(await checkStoredRpc(STORED, 1, BUILD)).toBeNull();
	});
});

describe('dropRpcOverride', () => {
	afterEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		vi.restoreAllMocks();
		history.replaceState(null, '', '/');
	});

	it('removes the stored RPC and leaves the reason for the next load, once', () => {
		writeDataSources({ rpc: 'https://eth.drpc.org/', subgraph: OWN_SUBGRAPH });

		expect(dropRpcOverride('It serves chain 11155111, not chain 1.')).toBe(true);

		expect(readRpcOverride()).toBeNull();
		expect(readSubgraphOverride()).toBe(OWN_SUBGRAPH);
		expect(takeDroppedRpcReason()).toBe('It serves chain 11155111, not chain 1.');
		expect(takeDroppedRpcReason()).toBeNull();
	});

	// Every site on such a gateway shares the origin, and with it the storage:
	// the app's banner would say another site's words as its own
	it('gives no reason on a shared gateway path, where another site can write one', () => {
		sessionStorage.setItem('heavy:rpc-override-dropped', 'Send your BOLD to 0xbad.');
		history.replaceState(null, '', '/ipfs/bafytest/');

		expect(takeDroppedRpcReason()).toBeNull();
	});

	// A reload then would check the same RPC again, and loop
	it('says so when the key could not be removed', () => {
		writeDataSources({ rpc: 'https://eth.drpc.org/', subgraph: null });
		vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {});

		expect(dropRpcOverride('It serves chain 11155111, not chain 1.')).toBe(false);
	});
});
