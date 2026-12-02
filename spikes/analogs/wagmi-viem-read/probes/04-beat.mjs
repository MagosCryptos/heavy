// Q4 (C5, R3): how a block is watched, and what it takes to read on each block.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import { createConfig, watchBlockNumber } from '@wagmi/core';
import { getBlockNumberQueryOptions, hashFn, readContractQueryOptions } from '@wagmi/core/query';
import { createPublicClient, createTransport, numberToHex } from 'viem';
import { arbitrum, base, mainnet, optimism, sepolia } from 'viem/chains';
import { abi, alice, makeNode, say, show, sleep, token } from './lib.mjs';

say('PROBE 04-beat');

// --- 1. the defaults of a client ---------------------------------------------
for (const chain of [mainnet, sepolia, optimism, base, arbitrum, undefined]) {
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({ chain, transport: node.transport() });
	say(
		`1 ${chain?.name ?? 'no chain'}: chain.blockTime`,
		chain?.blockTime,
		'-> pollingInterval',
		client.pollingInterval,
		'cacheTime',
		client.cacheTime
	);
}

// --- 2. polling: what is asked, and what is emitted ---------------------------
{
	const node = makeNode({ name: 'node', head: 100n });
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	const seen = [];
	const unwatch = client.watchBlockNumber({
		pollingInterval: 20,
		onBlockNumber: (n, prev) => seen.push(`${n}(prev ${prev})`)
	});
	await sleep(10);
	say(
		'2 emitOnBegin default (false): after 10 ms',
		node.count('eth_blockNumber'),
		'eth_blockNumber asked, emitted',
		show(seen)
	);
	await sleep(30);
	say('2 after the first interval: asked', node.count('eth_blockNumber'), 'emitted', show(seen));
	await sleep(45);
	say(
		'2 the head stood still for two more polls: asked',
		node.count('eth_blockNumber'),
		'emitted',
		show(seen)
	);
	node.head = 103n;
	await sleep(25);
	say(
		'2 the head jumped 100 -> 103 (pollingInterval 20 ms, blockTime 12 s, so emitMissed is false): emitted',
		show(seen)
	);
	node.head = 101n; // a node that lags
	await sleep(25);
	say(
		'2 a poll answered 101 after 103: emitted',
		show(seen),
		'(nothing new: a lower number is skipped)'
	);
	unwatch();
	const asked = node.count('eth_blockNumber');
	await sleep(50);
	say('2 after unwatch:', node.count('eth_blockNumber') - asked, 'more asked');
}
{
	const node = makeNode({ name: 'node', head: 100n });
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	const seen = [];
	const unwatch = client.watchBlockNumber({
		emitMissed: true,
		emitOnBegin: true,
		pollingInterval: 20,
		onBlockNumber: (n) => seen.push(n)
	});
	await sleep(10);
	node.head = 103n;
	await sleep(30);
	say('2 emitOnBegin + emitMissed, head 100 -> 103: emitted', show(seen));
	unwatch();
}
{
	// two watchers of one client with the same options share one poll
	const node = makeNode({ name: 'node', head: 100n });
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	const a = client.watchBlockNumber({ pollingInterval: 20, onBlockNumber() {} });
	const b = client.watchBlockNumber({ pollingInterval: 20, onBlockNumber() {} });
	await sleep(50);
	say(
		'2 two watchers, same client and options, 50 ms:',
		node.count('eth_blockNumber'),
		'eth_blockNumber (one poll for both)'
	);
	a();
	b();
}

// --- 3. a hidden tab ----------------------------------------------------------
{
	globalThis.document = {
		hidden: true,
		visibilityState: 'hidden',
		addEventListener() {},
		removeEventListener() {}
	};
	const node = makeNode({ name: 'node', head: 100n });
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	const unwatch = client.watchBlockNumber({ pollingInterval: 20, onBlockNumber() {} });
	await sleep(90);
	say(
		"3 document.visibilityState 'hidden' for 90 ms at pollingInterval 20:",
		node.count('eth_blockNumber'),
		'eth_blockNumber asked'
	);
	unwatch();
	delete globalThis.document;
}

// --- 4. a socket: eth_subscribe newHeads --------------------------------------
{
	const node = makeNode({ name: 'node', head: 100n });
	const subscriptions = [];
	// a transport whose type says 'webSocket', as viem's webSocket() transport's does
	const socket = () =>
		createTransport(
			{ key: 'webSocket', name: 'fake socket', request: node.request, type: 'webSocket' },
			{
				async subscribe({ params, onData, onError }) {
					subscriptions.push({ params, onData, onError });
					return { subscriptionId: '0x1', unsubscribe: async () => subscriptions.pop() };
				}
			}
		);
	const client = createPublicClient({ chain: mainnet, transport: socket });
	const seen = [];
	const unwatch = client.watchBlockNumber({
		onBlockNumber: (n, prev) => seen.push(`${n}(prev ${prev})`)
	});
	await sleep(10);
	say(
		'4 over a socket: subscribe params',
		show(subscriptions[0].params),
		'| eth_blockNumber asked',
		node.count('eth_blockNumber')
	);
	const push = (n) => subscriptions[0].onData({ result: { number: numberToHex(n) } });
	push(101n);
	push(102n);
	push(101n); // a reorg, or a lagging node behind a load balancer
	say('4 pushed 101, 102, 101: emitted', show(seen), '(the lower head is emitted too)');
	unwatch();
}

// --- 5. the recipe: watch the block, invalidate by hand ----------------------
{
	const node = makeNode({ name: 'node', head: 100n });
	const config = createConfig({
		chains: [mainnet],
		pollingInterval: 20,
		storage: null,
		transports: { [mainnet.id]: node.transport() }
	});
	const queryClient = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	const blockOptions = getBlockNumberQueryOptions(config, { chainId: 1 });
	say(
		'5 getBlockNumberQueryOptions: gcTime',
		blockOptions.gcTime,
		'| key',
		show(blockOptions.queryKey)
	);
	const options = readContractQueryOptions(config, {
		abi,
		address: token,
		functionName: 'balanceOf',
		args: [alice],
		chainId: 1
	});
	const stop = new QueryObserver(queryClient, options).subscribe(() => {});
	await sleep(10);
	say('5 a watched readContract query, no recipe: eth_call so far', node.count('eth_call'));
	node.head = 101n;
	await sleep(50);
	say(
		'5 the head moved, nothing watches it: eth_call',
		node.count('eth_call'),
		'(the query does not read again)'
	);
	// useBlockNumber({ watch: true }) is watchBlockNumber + setQueryData; the guide's effect is invalidateQueries
	const unwatch = watchBlockNumber(config, {
		onBlockNumber(blockNumber) {
			queryClient.setQueryData(blockOptions.queryKey, blockNumber);
			queryClient.invalidateQueries({ queryKey: options.queryKey });
		}
	});
	await sleep(30);
	const before = node.count('eth_call');
	node.head = 102n;
	await sleep(30);
	node.head = 103n;
	await sleep(30);
	say(
		'5 with the recipe, two new heads:',
		node.count('eth_call') - before,
		'more eth_call, each sent at',
		node.log.filter((r) => r.method === 'eth_call').at(-1).params[1],
		'(the head that set it off is not passed on to the read)'
	);
	unwatch();
	stop();
}
