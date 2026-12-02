// Q1 (C3): what is in the query key, and where the chain in it comes from.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import { createConfig, getChainId, switchChain, watchChainId } from '@wagmi/core';
import {
	getBalanceQueryKey,
	hashFn,
	readContractQueryKey,
	readContractQueryOptions,
	readContractsQueryKey
} from '@wagmi/core/query';
import { mainnet, optimism } from 'viem/chains';
import { abi, alice, makeNode, say, show, sleep, token, token2 } from './lib.mjs';

say('PROBE 01-key-chain');

// --- 1. The keys, as built -------------------------------------------------
const call = { abi, address: token, functionName: 'balanceOf', args: [alice] };
say('1a readContract key, no chainId: ', show(readContractQueryKey(call)));
say('1b readContract key, chainId 10: ', show(readContractQueryKey({ ...call, chainId: 10 })));
say(
	'1c readContract key, with what a caller may add: ',
	show(
		readContractQueryKey({
			...call,
			chainId: 1,
			blockNumber: 123n,
			account: alice,
			scopeKey: 'mine',
			query: { staleTime: 5 }
		})
	)
);
say(
	'1d readContracts key, no chainId: ',
	show(readContractsQueryKey({ contracts: [call, { ...call, address: token2 }] }))
);
say(
	'1e readContracts key, chainId 10 on the options: ',
	show(readContractsQueryKey({ chainId: 10, contracts: [call, { ...call, address: token2 }] }))
);
say(
	'1f readContracts key, chainId 10 on one contract only, 1 on the options: ',
	show(readContractsQueryKey({ chainId: 1, contracts: [call, { ...call, chainId: 10 }] }))
);
say('1g balance key, no chainId: ', show(getBalanceQueryKey({ address: alice })));
say('1h balance key, chainId 10: ', show(getBalanceQueryKey({ address: alice, chainId: 10 })));

// --- 2. @wagmi/core alone: no chainId passed, then the chain switches --------
function setup() {
	const a = makeNode({ name: 'chain1', value: 111n });
	const b = makeNode({ name: 'chain10', value: 999n });
	const config = createConfig({
		chains: [mainnet, optimism],
		storage: null,
		transports: { [mainnet.id]: a.transport(), [optimism.id]: b.transport() }
	});
	const queryClient = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	return { a, b, config, queryClient };
}

{
	const { a, b, config, queryClient } = setup();
	const options = readContractQueryOptions(config, call); // no chainId
	const observer = new QueryObserver(queryClient, options);
	let shown;
	const stop = observer.subscribe((result) => (shown = result));
	await sleep(20);
	say(
		'2a core alone, on chain',
		getChainId(config),
		': shows',
		show(shown.data),
		'| key',
		show(options.queryKey)
	);
	await switchChain(config, { chainId: optimism.id });
	await sleep(20);
	say(
		'2b after switchChain to',
		getChainId(config),
		': shows',
		show(shown.data),
		'| requests chain1',
		a.count('eth_call'),
		'chain10',
		b.count('eth_call'),
		'| queries in the cache',
		queryClient.getQueryCache().getAll().length
	);
	await observer.refetch();
	say(
		'2c after a refetch by hand: shows',
		show(shown.data),
		'| requests chain1',
		a.count('eth_call'),
		'chain10',
		b.count('eth_call'),
		'| queries in the cache',
		queryClient.getQueryCache().getAll().length,
		"(the same key now holds the other chain's answer)"
	);
	stop();
}

// --- 3. What the React hook adds: chainId ?? useChainId() in the key ---------
{
	const { a, b, config, queryClient } = setup();
	// useReadContract: readContractQueryOptions(config, { ...parameters, chainId: parameters.chainId ?? chainId })
	const optionsNow = () =>
		readContractQueryOptions(config, { ...call, chainId: getChainId(config) });
	const observer = new QueryObserver(queryClient, optionsNow());
	let shown;
	const stop = observer.subscribe((result) => (shown = result));
	// useChainId is useSyncExternalStore over watchChainId, so a switch re-renders the hook:
	const unwatch = watchChainId(config, { onChange: () => observer.setOptions(optionsNow()) });
	await sleep(20);
	say(
		'3a hook-like, on chain 1: shows',
		show(shown.data),
		'| key',
		show(observer.options.queryKey)
	);
	await switchChain(config, { chainId: optimism.id });
	say(
		'3b right after the switch: data',
		show(shown.data),
		'status',
		shown.status,
		'fetchStatus',
		shown.fetchStatus
	);
	await sleep(20);
	say(
		'3c once the new read landed: shows',
		show(shown.data),
		'| key',
		show(observer.options.queryKey),
		'| requests chain1',
		a.count('eth_call'),
		'chain10',
		b.count('eth_call')
	);
	say(
		'3d the cache still holds both:',
		queryClient
			.getQueryCache()
			.getAll()
			.map((q) => `chainId ${q.queryKey[1].chainId} -> ${show(q.state.data)}`)
			.join(' ; ')
	);
	unwatch();
	stop();
}

// --- 4. A fetch in flight when the chain changes ----------------------------
{
	// core alone: one key for both chains
	const { a, b, config, queryClient } = setup();
	a.delay = 60;
	const options = readContractQueryOptions(config, call);
	const observer = new QueryObserver(queryClient, options);
	let shown;
	const stop = observer.subscribe((result) => (shown = result));
	await sleep(10); // the read of chain 1 is in flight
	await switchChain(config, { chainId: optimism.id });
	await sleep(100);
	say(
		'4a core alone, the chain switched mid-read: config chain',
		getChainId(config),
		', shown',
		show(shown.data),
		"(chain 1's answer) | requests chain1",
		a.count('eth_call'),
		'chain10',
		b.count('eth_call')
	);
	stop();
}
{
	// hook-like: the key carries the chain
	const { a, b, config, queryClient } = setup();
	a.delay = 60;
	const optionsNow = () =>
		readContractQueryOptions(config, { ...call, chainId: getChainId(config) });
	const observer = new QueryObserver(queryClient, optionsNow());
	let shown;
	const stop = observer.subscribe((result) => (shown = result));
	const unwatch = watchChainId(config, { onChange: () => observer.setOptions(optionsNow()) });
	await sleep(10);
	const chain1Query = queryClient.getQueryCache().getAll()[0];
	await switchChain(config, { chainId: optimism.id });
	say(
		'4b hook-like, right after the switch: the chain-1 query is',
		chain1Query.state.fetchStatus,
		'(not cancelled)'
	);
	await sleep(100);
	say(
		'4c later: shown',
		show(shown.data),
		"(chain 10's) | the chain-1 query landed under its own key with",
		show(chain1Query.state.data),
		'| requests chain1',
		a.count('eth_call'),
		'chain10',
		b.count('eth_call')
	);
	unwatch();
	stop();
}
