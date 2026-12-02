// Q8 (R9): does an equal answer read again keep the object already held, with
// bigints in it; and what wagmi's hashFn is for.
import { QueryClient, QueryObserver, hashKey, replaceEqualDeep } from '@tanstack/query-core';
import { createConfig } from '@wagmi/core';
import {
	getBalanceQueryOptions,
	hashFn,
	readContractQueryOptions,
	readContractsQueryOptions,
	structuralSharing
} from '@wagmi/core/query';
import { mainnet } from 'viem/chains';
import { abi, alice, makeNode, say, show, sleep, token } from './lib.mjs';

say('PROBE 08-identity');

// --- 1. the function itself ---------------------------------------------------
{
	const held = { a: 1n, list: [{ debt: 5n, owner: alice }], tuple: [1n, 2n] };
	const equal = { a: 1n, list: [{ debt: 5n, owner: alice }], tuple: [1n, 2n] };
	const partly = { a: 1n, list: [{ debt: 6n, owner: alice }], tuple: [1n, 2n] };
	say(
		'1 wagmi structuralSharing is replaceEqualDeep:',
		structuralSharing(held, equal) === replaceEqualDeep(held, equal)
	);
	say(
		'1 an equal object with bigints: the held one is kept:',
		structuralSharing(held, equal) === held
	);
	const mixed = structuralSharing(held, partly);
	say(
		'1 one bigint differs: a new object,',
		mixed !== held,
		'| the untouched branch is the held one:',
		mixed.tuple === held.tuple,
		'| the changed branch is new:',
		mixed.list !== held.list
	);
	const heldMap = { m: new Map([[1, 1n]]), d: new Date(0) };
	const equalMap = { m: new Map([[1, 1n]]), d: new Date(0) };
	say(
		'1 a Map or a Date inside (not plain): held kept?',
		structuralSharing(heldMap, equalMap) === heldMap
	);
}

// --- 2. through a query: a refetch that brings an equal answer ----------------
{
	const node = makeNode({ name: 'node', value: 7n });
	const config = createConfig({
		chains: [mainnet],
		storage: null,
		transports: { [mainnet.id]: node.transport() }
	});
	const queryClient = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	const call = { abi, address: token, chainId: 1 };
	const cases = {
		'readContract pair() (a tuple of two bigints)': readContractQueryOptions(config, {
			...call,
			functionName: 'pair'
		}),
		'readContracts [pair(), balanceOf]': readContractsQueryOptions(config, {
			chainId: 1,
			contracts: [
				{ ...call, functionName: 'pair' },
				{ ...call, functionName: 'balanceOf', args: [alice] }
			]
		}),
		getBalance: getBalanceQueryOptions(config, { address: alice, chainId: 1 })
	};
	for (const [name, options] of Object.entries(cases)) {
		const observer = new QueryObserver(queryClient, options);
		let notified = 0;
		let shown;
		const stop = observer.subscribe((result) => {
			shown = result;
			notified++;
		});
		await sleep(15);
		const first = shown.data;
		const before = node.count('eth_call');
		await observer.refetch();
		const same = shown.data === first;
		node.value = 8n;
		await observer.refetch();
		say(
			`2 ${name}: sets structuralSharing itself:`,
			typeof options.structuralSharing === 'function',
			'| equal refetch keeps the object:',
			same,
			'| a changed answer gives a new one:',
			shown.data !== first,
			`(${node.count('eth_call') - before} more eth_call)`,
			'| data',
			show(shown.data)
		);
		node.value = 7n;
		stop();
	}
	// with structural sharing off, for contrast
	{
		const options = {
			...cases['readContract pair() (a tuple of two bigints)'],
			structuralSharing: false
		};
		queryClient.clear();
		const observer = new QueryObserver(queryClient, options);
		let shown;
		const stop = observer.subscribe((result) => (shown = result));
		await sleep(15);
		const first = shown.data;
		await observer.refetch();
		say('2 structuralSharing: false, equal refetch keeps the object:', shown.data === first);
		stop();
	}
}

// --- 3. hashFn: the key, not the data -----------------------------------------
{
	const key = ['readContract', { functionName: 'balanceOf', args: [1n], chainId: 1 }];
	const reordered = ['readContract', { chainId: 1, args: [1n], functionName: 'balanceOf' }];
	say('3 hashFn of a key with a bigint:', hashFn(key));
	say('3 key order does not matter:', hashFn(key) === hashFn(reordered));
	say(
		"3 the bigint 1n and the string '1' hash alike:",
		hashFn(['k', { args: [1n] }]) === hashFn(['k', { args: ['1'] }])
	);
	let thrown;
	try {
		hashKey(key);
	} catch (error) {
		thrown = error;
	}
	say(
		"3 TanStack's own hashKey on the same key:",
		thrown ? `throws ${thrown.name}: ${thrown.message}` : 'works'
	);

	// @wagmi/core's options do not carry the hash function: the React hook adds it
	const node = makeNode({ name: 'node' });
	const config = createConfig({
		chains: [mainnet],
		storage: null,
		transports: { [mainnet.id]: node.transport() }
	});
	const options = readContractQueryOptions(config, {
		abi,
		address: token,
		functionName: 'balanceOf',
		args: [alice],
		blockNumber: 5n,
		chainId: 1
	});
	say('3 readContractQueryOptions(...) has queryKeyHashFn:', 'queryKeyHashFn' in options);
	let failure;
	try {
		new QueryObserver(new QueryClient(), options);
	} catch (error) {
		failure = error;
	}
	say(
		'3 that options object (blockNumber: 5n in its key) on a plain QueryClient:',
		failure ? `throws ${failure.name}: ${failure.message}` : 'works'
	);
}
