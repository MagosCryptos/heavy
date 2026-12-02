// Q9: does anything in @wagmi/core's store clear or refetch queries when the
// chain or the account switches. And the defaults of the options it builds.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import {
	connect,
	createConfig,
	disconnect,
	getAccount,
	getChainId,
	mock,
	switchChain
} from '@wagmi/core';
import * as wagmiQuery from '@wagmi/core/query';
import { mainnet, optimism } from 'viem/chains';
import { abi, alice, bob, makeNode, say, show, sleep, token } from './lib.mjs';

say('PROBE 09-store-switch');

const { getBalanceQueryOptions, hashFn, readContractQueryOptions } = wagmiQuery;

const a = makeNode({ name: 'chain1', value: 111n });
const b = makeNode({ name: 'chain10', value: 999n });
const connector = mock({ accounts: [alice, bob] });
const config = createConfig({
	chains: [mainnet, optimism],
	connectors: [connector],
	storage: null,
	transports: { [mainnet.id]: a.transport(), [optimism.id]: b.transport() }
});
const queryClient = new QueryClient({
	defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
});
const events = [];
queryClient.getQueryCache().subscribe((event) => {
	if (event.type === 'updated') events.push(`updated:${event.action.type}`);
	else events.push(event.type);
});

await connect(config, { connector: config.connectors[0] });
const account = getAccount(config).address;
say('0 connected as', account, 'on chain', getChainId(config));

// queries as @wagmi/core alone builds them: pinned to chain 1, and one with no chain
const stops = [
	new QueryObserver(
		queryClient,
		readContractQueryOptions(config, {
			abi,
			address: token,
			functionName: 'balanceOf',
			args: [account],
			chainId: 1
		})
	).subscribe(() => {}),
	new QueryObserver(
		queryClient,
		readContractQueryOptions(config, { abi, address: token, functionName: 'totalSupply' })
	).subscribe(() => {}),
	new QueryObserver(queryClient, getBalanceQueryOptions(config, { address: account })).subscribe(
		() => {}
	)
];
await sleep(20);
const settle = async () => {
	await sleep(30);
	const seen = events.splice(0);
	return seen.length ? show(seen) : 'none';
};
say(
	'0 three watched queries read: cache events',
	await settle(),
	'| eth_call chain1',
	a.count('eth_call'),
	'chain10',
	b.count('eth_call')
);

// --- 1. the wallet switches chain --------------------------------------------
await switchChain(config, { chainId: optimism.id });
say(
	'1 the wallet switched to chain',
	getChainId(config),
	': query cache events',
	await settle(),
	'| eth_call chain1',
	a.count('eth_call'),
	'chain10',
	b.count('eth_call'),
	'| queries',
	queryClient.getQueryCache().getAll().length
);

// --- 2. the wallet switches account ------------------------------------------
config.connectors[0].onAccountsChanged([bob]);
say(
	'2 the wallet switched to account',
	getAccount(config).address,
	': query cache events',
	await settle(),
	'| queries',
	queryClient.getQueryCache().getAll().length
);

// --- 3. the wallet disconnects -----------------------------------------------
await disconnect(config);
say(
	'3 disconnected (status',
	getAccount(config).status + '): query cache events',
	await settle(),
	'| queries',
	queryClient.getQueryCache().getAll().length,
	'| the balance query still holds',
	show(
		queryClient
			.getQueryCache()
			.getAll()
			.find((q) => q.queryKey[0] === 'balance').state.data
	)
);
for (const stop of stops) stop();

// --- 4. does @wagmi/core hold a QueryClient at all ---------------------------
say(
	'4 keys of the config object:',
	show(Object.keys(config)),
	'| of config._internal:',
	show(Object.keys(config._internal))
);

// --- 5. the defaults of every *QueryOptions function -------------------------
{
	const tanstackOptions = [
		'gcTime',
		'staleTime',
		'retry',
		'retryDelay',
		'refetchInterval',
		'refetchIntervalInBackground',
		'refetchOnMount',
		'refetchOnWindowFocus',
		'refetchOnReconnect',
		'networkMode',
		'structuralSharing',
		'placeholderData',
		'queryKeyHashFn'
	];
	const builders = Object.keys(wagmiQuery).filter((name) => name.endsWith('QueryOptions'));
	const withDefaults = [];
	for (const name of builders) {
		let options;
		try {
			options = wagmiQuery[name](config, {});
		} catch (error) {
			withDefaults.push(`${name}: (threw ${error.message})`);
			continue;
		}
		const set = tanstackOptions.filter((key) => options[key] !== undefined);
		if (set.length)
			withDefaults.push(
				`${name}: ${set.map((key) => `${key}=${typeof options[key] === 'function' ? 'fn' : options[key]}`).join(', ')}`
			);
	}
	say(
		'5',
		builders.length,
		'functions named *QueryOptions; those that set a TanStack option beside queryKey, queryFn and enabled:'
	);
	for (const line of withDefaults) say('5  ', line);
	const plain = new QueryClient().getDefaultOptions();
	say(
		'5 a QueryClient made with no options has defaultOptions',
		show(plain),
		"(so staleTime 0, gcTime 5 min, retry 3, refetch on focus/reconnect/mount: TanStack's own)"
	);
}
