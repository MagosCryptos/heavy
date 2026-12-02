// Q3 (C1): what viem shares between identical requests, and what TanStack adds.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import { createConfig } from '@wagmi/core';
import { hashFn, readContractQueryOptions, readContractsQueryOptions } from '@wagmi/core/query';
import { createPublicClient, http } from 'viem';
import { mainnet } from 'viem/chains';
import { abi, alice, bob, makeNode, say, sleep, token } from './lib.mjs';

say('PROBE 03-sharing');

const call = { abi, address: token, functionName: 'balanceOf', args: [alice] };

// --- 1. two identical eth_call at once, no batch ------------------------------
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	await Promise.all([client.readContract(call), client.readContract(call)]);
	say('1 no batch, the same readContract twice at once:', node.count('eth_call'), 'eth_call');
	node.reset();
	await Promise.all([
		client.readContract({ ...call, blockNumber: 5n }),
		client.readContract({ ...call, blockNumber: 5n })
	]);
	say('1 the same with blockNumber 5n on both:', node.count('eth_call'), 'eth_call');
	node.reset();
	await Promise.all([client.getBalance({ address: alice }), client.getBalance({ address: alice })]);
	say('1 the same getBalance twice at once:', node.count('eth_getBalance'), 'eth_getBalance');
	// the per-request option an action hands through to the transport
	node.reset();
	node.delay = 5;
	const opted = { ...call, requestOptions: { dedupe: true } };
	const [x, y] = await Promise.all([client.readContract(opted), client.readContract(opted)]);
	say(
		'1 the same readContract twice at once, each with requestOptions: { dedupe: true }:',
		node.count('eth_call'),
		'eth_call, answers',
		String(x),
		String(y)
	);
	await client.readContract(opted);
	say(
		'1 and once more after it landed:',
		node.count('eth_call'),
		'eth_call in all (in flight only, nothing kept)'
	);
	node.delay = 0;
}

// --- 2. batch.multicall: aggregates, does not merge --------------------------
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({
		batch: { multicall: true },
		chain: mainnet,
		transport: node.transport()
	});
	await Promise.all([client.readContract(call), client.readContract(call)]);
	for (const line of node.lines())
		say('2 batch.multicall, the same readContract twice at once:', line);
	node.reset();
	await client.readContract(call);
	await client.readContract(call);
	say('2 one after the other (wait: 0 is one setTimeout(0)):', node.count('eth_call'), 'eth_call');
	node.reset();
	await Promise.all([
		client.readContract(call),
		client.readContract({ ...call, blockNumber: 5n }),
		client.readContract({ ...call, blockTag: 'safe' })
	]);
	for (const line of node.lines()) say('2 three block parameters at once, a batch each:', line);
	node.reset();
	await Promise.all([
		client.multicall({ contracts: [call, { ...call, args: [bob] }] }),
		client.multicall({ contracts: [call] }),
		client.readContract(call)
	]);
	for (const line of node.lines()) say('2 two multicall actions and a readContract at once:', line);
}
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({
		batch: { multicall: { wait: 30 } },
		chain: mainnet,
		transport: node.transport()
	});
	const first = client.readContract(call);
	await sleep(10);
	const second = client.readContract({ ...call, args: [bob] });
	await Promise.all([first, second]);
	for (const line of node.lines()) say('2 wait: 30, calls 10 ms apart:', line);
}
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({
		batch: { multicall: { deployless: true } },
		chain: mainnet,
		transport: node.transport()
	});
	node.intercept = ({ method, params }) => {
		if (method !== 'eth_call') return;
		say(
			'2 deployless: true: eth_call has to =',
			String(params[0].to),
			', data of',
			(params[0].data.length - 2) / 2,
			'bytes (the multicall3 bytecode is sent as a contract creation)'
		);
		throw Object.assign(new Error('the fake node does not run creation code'), { code: -32601 });
	};
	await client.readContract(call).catch(() => {});
}

// --- 3. which requests are deduped, and for how long -------------------------
{
	const node = makeNode({ name: 'node' });
	node.delay = 5;
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	await Promise.all([client.getChainId(), client.getChainId()]);
	say('3 getChainId twice at once:', node.count('eth_chainId'), 'eth_chainId');
	await client.getChainId();
	say(
		'3 and once more after it landed:',
		node.count('eth_chainId'),
		'eth_chainId in all (in flight only)'
	);

	say('3 client.cacheTime', client.cacheTime, 'pollingInterval', client.pollingInterval);
	await Promise.all([client.getBlockNumber(), client.getBlockNumber()]);
	await client.getBlockNumber();
	say(
		'3 getBlockNumber three times within cacheTime:',
		node.count('eth_blockNumber'),
		'eth_blockNumber'
	);
	await client.getBlockNumber({ cacheTime: 0 });
	say(
		'3 getBlockNumber({ cacheTime: 0 }):',
		node.count('eth_blockNumber'),
		'eth_blockNumber in all'
	);
	const other = createPublicClient({ chain: mainnet, transport: node.transport() });
	await other.getBlockNumber();
	say(
		'3 another client of the same node:',
		node.count('eth_blockNumber'),
		'eth_blockNumber in all (the key is the client uid)'
	);
}

// --- 4. the http transport's batch -------------------------------------------
{
	const posts = [];
	const fetchFn = async (_url, init) => {
		const body = JSON.parse(init.body);
		posts.push(body);
		const answer = (r) => ({
			jsonrpc: '2.0',
			id: r.id,
			result: r.method === 'eth_blockNumber' ? '0x64' : '0x' + '0'.repeat(63) + '7'
		});
		return new Response(JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)), {
			headers: { 'Content-Type': 'application/json' }
		});
	};
	const describe = () =>
		posts
			.map((b) => (Array.isArray(b) ? `[${b.map((r) => r.method).join(', ')}]` : b.method))
			.join(' ; ');
	const plain = createPublicClient({
		chain: mainnet,
		transport: http('http://node.invalid', { fetchFn })
	});
	await Promise.all([
		plain.readContract(call),
		plain.readContract(call),
		plain.getBlockNumber({ cacheTime: 0 })
	]);
	say('4 http, no batch:', posts.length, 'POSTs:', describe());
	posts.length = 0;
	const batched = createPublicClient({
		chain: mainnet,
		transport: http('http://node.invalid', { batch: true, fetchFn })
	});
	await Promise.all([
		batched.readContract(call),
		batched.readContract(call),
		batched.getBlockNumber({ cacheTime: 0 })
	]);
	say('4 http, batch: true:', posts.length, 'POST:', describe());
}

// --- 5. TanStack on top, as wagmi's createConfig makes the client ------------
{
	const node = makeNode({ name: 'node' });
	const config = createConfig({
		chains: [mainnet],
		storage: null,
		transports: { [mainnet.id]: node.transport() }
	});
	say('5 the client createConfig made has batch =', JSON.stringify(config.getClient().batch));
	const queryClient = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	const watch = (options) => new QueryObserver(queryClient, options).subscribe(() => {});

	// the same key twice
	const same = { ...call, chainId: 1 };
	const stops = [
		watch(readContractQueryOptions(config, same)),
		watch(readContractQueryOptions(config, same))
	];
	await sleep(20);
	for (const line of node.lines()) say('5 two observers, one key:', line);
	say('5 queries in the cache:', queryClient.getQueryCache().getAll().length);
	node.reset();

	// different keys, the same call on the wire
	stops.push(
		watch(readContractQueryOptions(config, { ...same, args: [bob] })),
		watch(readContractQueryOptions(config, { ...same, args: [bob], scopeKey: 'other' })),
		watch(readContractsQueryOptions(config, { chainId: 1, contracts: [{ ...call, args: [bob] }] }))
	);
	await sleep(20);
	for (const line of node.lines()) say('5 three keys that all read balanceOf(bob):', line);
	say('5 queries in the cache:', queryClient.getQueryCache().getAll().length);
	for (const stop of stops) stop();
}
{
	// the same without the multicall batch
	const node = makeNode({ name: 'node' });
	const config = createConfig({
		batch: { multicall: false },
		chains: [mainnet],
		storage: null,
		transports: { [mainnet.id]: node.transport() }
	});
	const queryClient = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	const watch = (options) => new QueryObserver(queryClient, options).subscribe(() => {});
	const stops = [
		watch(readContractQueryOptions(config, { ...call, chainId: 1 })),
		watch(readContractQueryOptions(config, { ...call, chainId: 1, scopeKey: 'other' }))
	];
	await sleep(20);
	say(
		'5 batch.multicall: false, two keys that read the same call:',
		node.count('eth_call'),
		'eth_call'
	);
	for (const stop of stops) stop();
}
