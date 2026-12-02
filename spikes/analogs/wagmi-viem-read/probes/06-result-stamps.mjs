// Q6 (C4): does a query result say the chain or the block it was read at.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import { createConfig, getBlockNumber } from '@wagmi/core';
import { hashFn, readContractQueryOptions, readContractsQueryOptions } from '@wagmi/core/query';
import { mainnet } from 'viem/chains';
import { abi, alice, makeNode, say, show, sleep, token } from './lib.mjs';

say('PROBE 06-result-stamps');

const node = makeNode({ name: 'node', head: 100n });
node.answerWithHead = true;
const config = createConfig({
	chains: [mainnet],
	storage: null,
	transports: { [mainnet.id]: node.transport() }
});
const queryClient = new QueryClient({
	defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
});
const call = { abi, address: token, functionName: 'balanceOf', args: [alice] };

// --- 1. what a result holds ---------------------------------------------------
{
	const observer = new QueryObserver(
		queryClient,
		readContractQueryOptions(config, { ...call, chainId: 1 })
	);
	let shown;
	const stop = observer.subscribe((result) => (shown = result));
	await sleep(20);
	const fields = Object.keys(shown).filter((key) => typeof shown[key] !== 'function');
	say('1 the fields of a readContract query result:', fields.join(', '));
	say(
		'1 of them about a chain or a block:',
		show(fields.filter((key) => /chain|block/i.test(key)))
	);
	say(
		'1 data:',
		show(shown.data),
		'| dataUpdatedAt is a wall-clock time:',
		typeof shown.dataUpdatedAt
	);
	const query = queryClient.getQueryCache().getAll()[0];
	say('1 the fields of the query state:', Object.keys(query.state).join(', '));
	stop();
}
{
	const observer = new QueryObserver(
		queryClient,
		readContractsQueryOptions(config, { chainId: 1, contracts: [call] })
	);
	let shown;
	const stop = observer.subscribe((result) => (shown = result));
	await sleep(20);
	say('1 a readContracts result row:', show(shown.data[0]), '(result and status, nothing else)');
	stop();
}

// --- 2. what the app has to do: name the block itself -------------------------
{
	queryClient.clear();
	let shown;
	let observer;
	const stops = [];
	const loadingSeen = [];
	// each new head: ask the head, then pass it to every read, which puts it in the key
	for (const head of [100n, 101n, 102n]) {
		node.head = head;
		const blockNumber = await getBlockNumber(config, { cacheTime: 0 });
		const options = readContractQueryOptions(config, { ...call, blockNumber, chainId: 1 });
		if (!observer) {
			observer = new QueryObserver(queryClient, options);
			stops.push(observer.subscribe((result) => (shown = result)));
		} else observer.setOptions(options);
		loadingSeen.push(observer.getCurrentResult().data === undefined);
		await sleep(20);
		say(
			'2 head',
			show(head),
			': key says blockNumber',
			show(observer.options.queryKey[1].blockNumber),
			'| eth_call sent at',
			node.log.filter((r) => r.method === 'eth_call').at(-1).params[1],
			'| data',
			show(shown.data)
		);
	}
	say(
		'2 queries in the cache after three heads:',
		queryClient.getQueryCache().getAll().length,
		'(a new key each block; the old ones stay for gcTime)'
	);
	say(
		'2 data was undefined at each change of key:',
		show(loadingSeen),
		'(unless the app sets placeholderData)'
	);
	for (const stop of stops) stop();
}
