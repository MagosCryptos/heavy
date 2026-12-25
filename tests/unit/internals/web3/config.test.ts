import { describe, it, expect, afterEach, vi } from 'vitest';
import { createConfig, getClient, readContracts } from '@wagmi/core';
import {
	custom,
	decodeFunctionData,
	encodeAbiParameters,
	encodeFunctionResult,
	erc20Abi,
	multicall3Abi,
	type Hex
} from 'viem';
import { chain, readTransport, wagmiConfig } from '#lib/internals/web3/config.js';
import { subscribeRpcAnswers, subscribeRpcFailures } from '#lib/internals/web3/rpcStatus.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const TOKEN = '0x6B175474E89094C44Da98b954EedeAC495271d0F';
const ONE = encodeAbiParameters([{ type: 'uint256' }], [1n]);

/**
 * A transport that counts eth_calls. A call to Multicall3 gets one success per
 * aggregated call; any other call gets a single uint256.
 */
function countingTransport() {
	const calls: { to: string }[] = [];
	const transport = custom({
		async request({ method, params }) {
			if (method === 'eth_chainId') return `0x${chain.id.toString(16)}`;
			if (method !== 'eth_call') throw new Error(`unexpected ${method}`);
			const [{ to, data }] = params as [{ to: string; data: Hex }];
			calls.push({ to });
			if (to.toLowerCase() !== MULTICALL3.toLowerCase()) return ONE;
			const { args } = decodeFunctionData({ abi: multicall3Abi, data });
			const batch = args[0] as readonly unknown[];
			return encodeFunctionResult({
				abi: multicall3Abi,
				functionName: 'aggregate3',
				result: batch.map(() => ({ success: true, returnData: ONE }))
			});
		}
	});
	return { calls, transport };
}

// The web3state layer reads each chain's block time off its chain in the
// config it is told, so the app's chain says the one its periods go by
describe('the chain the app reads', () => {
	it('says the block time the app’s periods go by', () => {
		expect(chain.blockTime).toBe(BLOCK_TIME_MS);
	});
});

describe('chain', () => {
	// Without multicall3 on the chain, wagmi's readContracts fell back to one
	// eth_call per contract call: the bribe scan alone was 104 requests per
	// initiative, and the app idled at about 54 requests a minute
	it('batches a readContracts into one eth_call', async () => {
		const { calls, transport } = countingTransport();
		const config = createConfig({ chains: [chain], transports: { [chain.id]: transport } });

		const results = await readContracts(config, {
			allowFailure: false,
			contracts: [0, 1, 2].map(() => ({
				address: TOKEN,
				abi: erc20Abi,
				functionName: 'totalSupply' as const
			}))
		});

		expect(results).toEqual([1n, 1n, 1n]);
		expect(calls).toEqual([{ to: MULTICALL3 }]);
	});

	it('reaches the app’s wagmi config', () => {
		const client = getClient(wagmiConfig, { chainId: chain.id });
		expect(client?.chain.contracts?.multicall3?.address).toBe(MULTICALL3);
	});
});

describe('wagmiConfig (reads)', () => {
	it('reads from the configured RPC first, with WalletConnect’s RPC as the fallback', async () => {
		const { CHAIN_CONFIG } = await import('#lib/internals/web3/env.js');
		const client = getClient(wagmiConfig, { chainId: chain.id });
		const transports = (client?.transport as { transports?: { value?: { url?: string } }[] })
			.transports;
		const urls = transports?.map((t) => t.value?.url);

		expect(urls?.[0]).toBe(CHAIN_CONFIG.rpcUrl);
		expect(urls?.[1]).toMatch(/^https:\/\/rpc\.walletconnect\.org\/v1\/\?chainId=eip155%3A1&/);
		expect(urls).toHaveLength(2);
	});

	// Both configs default to the same localStorage key: a read config that
	// stored its state would overwrite the connection the wallet config
	// remembers, and a returning user would come back disconnected
	it('stores nothing and has no connectors', () => {
		expect(wagmiConfig.storage).toBeNull();
		expect(wagmiConfig.connectors).toEqual([]);
	});
});

describe('a stored RPC override', () => {
	afterEach(() => {
		localStorage.clear();
		vi.resetModules();
	});

	async function readUrls() {
		vi.resetModules();
		const config = await import('#lib/internals/web3/config.js');
		const client = getClient(config.wagmiConfig, { chainId: config.chain.id });
		const transports = (client?.transport as { transports?: { value?: { url?: string } }[] })
			.transports;
		return {
			urls: transports?.map((t) => t.value?.url),
			chainRpc: config.chain.rpcUrls.default.http[0]
		};
	}

	// The Data sources modal stores it and reloads; reads must then go to it
	it('replaces the configured RPC at load, keeping WalletConnect’s behind it', async () => {
		localStorage.setItem('heavy:rpc-override', 'https://eth-mainnet.g.alchemy.com/v2/KEY');

		const { urls, chainRpc } = await readUrls();

		expect(urls?.[0]).toBe('https://eth-mainnet.g.alchemy.com/v2/KEY');
		expect(urls?.[1]).toMatch(/^https:\/\/rpc\.walletconnect\.org\/v1\//);
		expect(chainRpc).toBe('https://eth-mainnet.g.alchemy.com/v2/KEY');
	});

	it('is ignored when this build doesn’t allow it', async () => {
		localStorage.setItem('heavy:rpc-override', 'https://rpc.attacker.example/');

		const { urls } = await readUrls();

		expect(urls?.[0]).toBe('https://ethereum-rpc.publicnode.com');
	});
});

// viem's fallback starts every request at the first RPC, so one that takes
// requests and never answers cost each of them the whole timeout, ten seconds,
// for as long as it hung: the page looked frozen, and nothing said why
describe('readTransport: a configured RPC that takes a request and never answers', () => {
	const CONFIGURED = 'ethereum-rpc.publicnode.com';
	const BEHIND = 'rpc.walletconnect.org';
	const MINUTE = 60_000;

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.doUnmock('#lib/utils/timing.js');
		vi.resetModules();
	});

	/** The two RPCs, as `stands` says of each, and `ask`, which says who was asked and who answered */
	async function twoRpcs() {
		vi.resetModules();
		vi.doMock('#lib/utils/timing.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/utils/timing.js')>()),
			NETWORK_TIMEOUT_MS: 50
		}));
		// The timeouts are real, and the test moves the clock on by a minute
		vi.useFakeTimers({ toFake: ['Date'] });
		const stands: Record<string, 'answers' | 'hangs' | 'refuses'> = {
			[CONFIGURED]: 'hangs',
			[BEHIND]: 'answers'
		};
		const asked: string[] = [];
		const gaveUp: string[] = [];
		const requests: string[] = [];
		vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
			const { host } = new URL(url);
			asked.push(host);
			requests.push(host);
			if (stands[host] === 'refuses') return new Response('no backend', { status: 503 });
			if (stands[host] === 'hangs') {
				await new Promise((_resolve, reject) => {
					init.signal!.addEventListener('abort', () => {
						gaveUp.push(host);
						reject(init.signal!.reason);
					});
				});
			}
			return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: host }), {
				headers: { 'content-type': 'application/json' }
			});
		});
		const { chain, readTransport } = await import('#lib/internals/web3/config.js');
		const transport = readTransport()({ chain });
		const ask = async () => {
			asked.length = gaveUp.length = 0;
			const answeredBy = await transport.request({ method: 'eth_blockNumber' });
			return { answeredBy, asked: [...asked], gaveUp: [...gaveUp] };
		};
		const passes = (ms: number) => vi.setSystemTime(Date.now() + ms);
		return { stands, ask, passes, gaveUp, requests };
	}

	it('costs one request the timeout: from the next on the other is asked first', async () => {
		const { ask, passes } = await twoRpcs();

		expect(await ask()).toEqual({
			answeredBy: BEHIND,
			asked: [CONFIGURED, BEHIND],
			gaveUp: [CONFIGURED]
		});
		expect(await ask()).toEqual({ answeredBy: BEHIND, asked: [BEHIND], gaveUp: [] });
		passes(MINUTE - 1);
		expect((await ask()).asked).toEqual([BEHIND]);
	});

	it('is asked again beside a request each minute, which waits for the other alone', async () => {
		const { ask, passes, gaveUp, requests } = await twoRpcs();
		await ask();

		for (let minute = 1; minute <= 2; minute++) {
			passes(MINUTE);
			const { answeredBy, asked, gaveUp: before } = await ask();
			expect(answeredBy).toBe(BEHIND);
			expect(asked.toSorted()).toEqual([CONFIGURED, BEHIND].toSorted());
			expect(before).toEqual([]);
			expect((await ask()).asked).toEqual([BEHIND]);
			await vi.waitFor(() => expect(gaveUp).toEqual([CONFIGURED]));
			expect((await ask()).asked).toEqual([BEHIND]);
		}
		// Once each time: viem asks again 150 ms after a request it may retry
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(requests.filter((host) => host === CONFIGURED)).toHaveLength(3);
	});

	it('is asked first again once it has answered', async () => {
		const { stands, ask, passes } = await twoRpcs();
		await ask();
		stands[CONFIGURED] = 'answers';
		expect((await ask()).asked).toEqual([BEHIND]);

		passes(MINUTE);
		await ask();

		await vi.waitFor(async () =>
			expect(await ask()).toEqual({ answeredBy: CONFIGURED, asked: [CONFIGURED], gaveUp: [] })
		);
	});

	it('is asked where the other one fails meanwhile, and first again once it answered that', async () => {
		const { stands, ask } = await twoRpcs();
		await ask();
		stands[CONFIGURED] = 'answers';
		stands[BEHIND] = 'refuses';

		expect(await ask()).toEqual({
			answeredBy: CONFIGURED,
			asked: [BEHIND, CONFIGURED],
			gaveUp: []
		});
		expect((await ask()).asked).toEqual([CONFIGURED]);
	});

	// It costs a request no wait, and is back in use as soon as it answers
	it('is asked first each time where it fails at once', async () => {
		const { stands, ask } = await twoRpcs();
		stands[CONFIGURED] = 'refuses';

		for (let request = 0; request < 2; request++) {
			expect(await ask()).toEqual({
				answeredBy: BEHIND,
				asked: [CONFIGURED, BEHIND],
				gaveUp: []
			});
		}
	});
});

describe('readTransport: what the RPC status hears', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.doUnmock('#lib/internals/web3/env.js');
		vi.doUnmock('#lib/utils/timing.js');
		vi.resetModules();
	});

	// viem's own default was left to stand for it; every request the app makes
	// gets the one timeout (utils/timing.ts)
	it('gives up on a request after the network timeout', async () => {
		vi.resetModules();
		vi.doMock('#lib/utils/timing.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/utils/timing.js')>()),
			NETWORK_TIMEOUT_MS: 20
		}));
		const hanging = vi.fn(
			(_url: string, init?: RequestInit) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
				})
		);
		vi.stubGlobal('fetch', hanging);
		const config = await import('#lib/internals/web3/config.js');

		await expect(
			config
				.readTransport()({ chain: config.chain, retryCount: 0 })
				.request({ method: 'eth_blockNumber' })
		).rejects.toMatchObject({ name: 'TimeoutError' });
		expect(hanging).toHaveBeenCalled();
	}, 2000);

	function hears() {
		const answered = vi.fn();
		const failed = vi.fn();
		const stops = [subscribeRpcAnswers(answered), subscribeRpcFailures(failed)];
		return { answered, failed, stop: () => stops.forEach((stop) => stop()) };
	}

	const answer = (result: unknown) =>
		new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), {
			headers: { 'content-type': 'application/json' }
		});

	it('hears a request that came back, behind WalletConnect’s fallback', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer('0x1')));
		const { answered, failed, stop } = hears();

		await readTransport()({ chain, retryCount: 0 }).request({ method: 'eth_blockNumber' });
		stop();

		expect(answered).toHaveBeenCalledTimes(1);
		expect(failed).not.toHaveBeenCalled();
	});

	it('hears a request that never reached it, once the fallback has failed too', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
		const { answered, failed, stop } = hears();

		await expect(
			readTransport()({ chain, retryCount: 0 }).request({ method: 'eth_blockNumber' })
		).rejects.toThrow();
		stop();

		expect(failed).toHaveBeenCalledTimes(1);
		expect(answered).not.toHaveBeenCalled();
	});

	const refusal = (status: number, code: number) =>
		vi.fn(
			async () =>
				new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code, message: 'no' } }), {
					status,
					headers: { 'content-type': 'application/json' }
				})
		);

	async function hearsOf(fetched: ReturnType<typeof refusal>) {
		vi.stubGlobal('fetch', fetched);
		vi.useFakeTimers();
		const { answered, failed, stop } = hears();
		const refused = expect(
			readTransport()({ chain, retryCount: 0 }).request({ method: 'eth_blockNumber' })
		).rejects.toThrow();
		// viem asks again after a pause where it takes the error for a rate limit
		await vi.runAllTimersAsync();
		await refused;
		stop();
		return { answered: answered.mock.calls.length, failed: failed.mock.calls.length };
	}

	// A provider refuses in the words of an answer: a JSON-RPC error, under an
	// HTTP error status or with a rate limit's code. Taken for one, it cleared the
	// banner that offers another RPC while every read was refused
	it.each([
		['a rate limit', 429, -32005],
		['a rate limit in the HTTP status’s own number', 429, 429],
		['a key it does not take', 401, -32000],
		['no backend to ask', 503, -32603],
		['a rate limit with HTTP 200', 200, -32005],
		['a rate limit with HTTP 200, by QuickNode’s code', 200, -32007],
		['a rate limit with HTTP 200, by HTTP’s number', 200, 429]
	])('hears %s as no answer (HTTP %i, code %i)', async (_label, status, code) => {
		expect(await hearsOf(refusal(status, code))).toEqual({ answered: 0, failed: 1 });
	});

	it.each([
		['a revert', 3],
		['a parameter it does not take', -32602],
		['a block it does not have', -32000]
	])('hears %s as an answer (code %i)', async (_label, code) => {
		expect(await hearsOf(refusal(200, code))).toEqual({ answered: 1, failed: 0 });
	});

	it('hears them with no fallback configured as well', async () => {
		vi.resetModules();
		vi.doMock('#lib/internals/web3/env.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/web3/env.js')>()),
			hasWalletConnectReadFallback: () => false
		}));
		const config = await import('#lib/internals/web3/config.js');
		const status = await import('#lib/internals/web3/rpcStatus.js');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer('0x1')));
		const answered = vi.fn();
		const stop = status.subscribeRpcAnswers(answered);

		await config.readTransport()({ chain: config.chain, retryCount: 0 }).request({
			method: 'eth_blockNumber'
		});
		stop();

		expect(answered).toHaveBeenCalledTimes(1);
	});
});
