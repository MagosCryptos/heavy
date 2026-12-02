// Q7 (R5): what happens to the queries when a transaction is mined, and what
// grouping the keys give an app that invalidates by hand.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import { createConfig, waitForTransactionReceipt } from '@wagmi/core';
import {
	getBalanceQueryOptions,
	hashFn,
	readContractQueryOptions,
	readContractsQueryOptions,
	waitForTransactionReceiptQueryOptions
} from '@wagmi/core/query';
import { mainnet } from 'viem/chains';
import { abi, alice, bob, makeNode, say, show, sleep, token, token2 } from './lib.mjs';

say('PROBE 07-after-tx');

const hash = `0x${'ab'.repeat(32)}`;
const node = makeNode({ name: 'node', head: 100n });
const zeros = (n) => `0x${'0'.repeat(n)}`;
node.intercept = ({ method }) => {
	if (method === 'eth_getTransactionReceipt')
		return {
			blockHash: `0x${'cd'.repeat(32)}`,
			blockNumber: '0x65',
			contractAddress: null,
			cumulativeGasUsed: '0x5208',
			effectiveGasPrice: '0x1',
			from: alice,
			gasUsed: '0x5208',
			logs: [],
			logsBloom: zeros(512),
			status: '0x1',
			to: token,
			transactionHash: hash,
			transactionIndex: '0x0',
			type: '0x2'
		};
};
const config = createConfig({
	chains: [mainnet],
	storage: null,
	transports: { [mainnet.id]: node.transport() }
});
const queryClient = new QueryClient({
	defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
});

const call = { abi, address: token, functionName: 'balanceOf', args: [alice], chainId: 1 };
const queries = {
	'readContract token.balanceOf(alice)': readContractQueryOptions(config, call),
	'readContract token.totalSupply()': readContractQueryOptions(config, {
		...call,
		functionName: 'totalSupply',
		args: undefined
	}),
	'readContract token2.balanceOf(bob)': readContractQueryOptions(config, {
		...call,
		address: token2,
		args: [bob]
	}),
	'readContracts [token.balanceOf(alice)]': readContractsQueryOptions(config, {
		chainId: 1,
		contracts: [call]
	}),
	'balance alice': getBalanceQueryOptions(config, { address: alice, chainId: 1 })
};
const fetches = Object.fromEntries(Object.keys(queries).map((name) => [name, 0]));
const stops = Object.entries(queries).map(([name, options]) =>
	new QueryObserver(queryClient, {
		...options,
		queryFn: (context) => {
			fetches[name]++;
			return options.queryFn(context);
		}
	}).subscribe(() => {})
);
await sleep(20);
const snapshot = () => ({ ...fetches });
const refetched = (before) => Object.keys(fetches).filter((name) => fetches[name] > before[name]);

// --- 1. a transaction is mined ------------------------------------------------
{
	const before = snapshot();
	const receipt = await waitForTransactionReceipt(config, { hash });
	await sleep(30);
	say(
		'1 waitForTransactionReceipt (the action) resolved: status',
		receipt.status,
		', blockNumber',
		show(receipt.blockNumber),
		', chainId',
		receipt.chainId,
		'| queries read again:',
		show(refetched(before))
	);
}
{
	// useWaitForTransactionReceipt is useQuery(waitForTransactionReceiptQueryOptions(...))
	const before = snapshot();
	const options = waitForTransactionReceiptQueryOptions(config, { chainId: 1, hash });
	let shown;
	const stop = new QueryObserver(queryClient, options).subscribe((result) => (shown = result));
	await sleep(30);
	say(
		'1 the query the hook runs: key',
		show(options.queryKey),
		'-> status',
		shown.status,
		'| queries read again:',
		show(refetched(before))
	);
	stop();
}

// --- 2. grouping, for the app that invalidates by hand ------------------------
async function invalidate(label, filters) {
	const before = snapshot();
	await queryClient.invalidateQueries(filters);
	await sleep(10);
	say(`2 invalidateQueries(${label}) reads again:`, show(refetched(before)));
}
await invalidate("{ queryKey: ['readContract'] }", { queryKey: ['readContract'] });
await invalidate("{ queryKey: ['readContract', { address: token }] }", {
	queryKey: ['readContract', { address: token }]
});
await invalidate("{ queryKey: ['readContract', { functionName: 'balanceOf' }] }", {
	queryKey: ['readContract', { functionName: 'balanceOf' }]
});
await invalidate("{ queryKey: ['readContracts', { contracts: [{ address: token }] }] }", {
	queryKey: ['readContracts', { contracts: [{ address: token }] }]
});
await invalidate('a predicate over every key that names token anywhere', {
	predicate: (query) => JSON.stringify(query.queryKey).includes(token)
});
await invalidate('no filter', undefined);
say(
	'2 the first elements of the keys in the cache:',
	show([
		...new Set(
			queryClient
				.getQueryCache()
				.getAll()
				.map((q) => q.queryKey[0])
		)
	])
);

for (const stop of stops) stop();

// --- 3. an invalidation that arrives while a read is in flight ----------------
// (TanStack's rule, with wagmi's queryFn, which hands viem no abort signal)
{
	const slow = makeNode({ name: 'slow', value: 1n });
	slow.delay = 40;
	const slowConfig = createConfig({
		chains: [mainnet],
		storage: null,
		transports: { [mainnet.id]: slow.transport() }
	});
	const client = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	let shown;
	const stop = new QueryObserver(client, readContractQueryOptions(slowConfig, call)).subscribe(
		(result) => (shown = result)
	);
	await sleep(10); // the first read is in flight, begun "before the transaction"
	slow.value = 2n; // the transaction lands: the chain now answers 2
	await client.invalidateQueries({ queryKey: ['readContract'] });
	await sleep(60);
	say(
		'3 first read in flight (no data yet), then invalidateQueries:',
		slow.count('eth_call'),
		'eth_call, shows',
		show(shown.data),
		'(the answer from before the transaction) | the query now says isInvalidated',
		client.getQueryCache().getAll()[0].state.isInvalidated
	);
	// now with data held: a refetch in flight, begun before the transaction
	slow.reset();
	slow.value = 2n;
	const inFlight = client.refetchQueries({ queryKey: ['readContract'] });
	await sleep(10);
	slow.value = 3n; // the transaction lands
	await client.invalidateQueries({ queryKey: ['readContract'] });
	await inFlight;
	await sleep(60);
	say(
		'3 data held, a refetch in flight, then invalidateQueries:',
		slow.count('eth_call'),
		'eth_call, shows',
		show(shown.data),
		'(the earlier read was dropped and replaced)'
	);
	stop();
}
