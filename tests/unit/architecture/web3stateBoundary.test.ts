import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers, withoutComments } from './sources';

/**
 * `src/lib/web3state/` is a library in waiting: it will be taken out of the app
 * and stand alone. So it imports its own files and the packages it would
 * depend on, and nothing of the app: no `#lib/` module, no SvelteKit one, no
 * constant, type or helper of the app's. What it needs from the app is
 * passed in (`configure`, a reader, a tag).
 */
const LAYER = 'src/lib/web3state';

/** The packages the layer may depend on, each with its subpaths */
const PACKAGES = ['svelte', 'viem', '@wagmi/core'];

/**
 * What the layer takes from the packages it shares with the app, all of it:
 * the functions it runs (`runs`) and the types its own are written in
 * (`types`). They are what the package it becomes declares as peer
 * dependencies, so that it runs the app's copies (two copies of viem, and no
 * error of one is an `instanceof` the other's; two of wagmi, and the config
 * the app tells is not the layer's `Config`). The functions say what the
 * layer does with a chain; the types of `@wagmi/core` are in what the layer
 * exports (the reads and the write take and hand back wagmi's shapes,
 * `configure` its `Config`), so a major version of wagmi is one of the
 * layer's. Svelte's runes are the compiler's and are not listed. One more
 * name, or one no longer taken, fails the test: what the layer needs of a
 * package changes by an edit here.
 */
const TAKEN: Record<string, { runs: string[]; types: string[] }> = {
	svelte: { runs: ['flushSync', 'getAbortSignal', 'tick', 'untrack'], types: [] },
	viem: {
		// To tell a revert from a failure and a node's words from a call's, to
		// estimate a call's gas, and to say which function of its ABI a call is
		runs: [
			'BaseError',
			'ContractFunctionRevertedError',
			'InternalRpcError',
			'encodeFunctionData',
			'getAbiItem'
		],
		types: [
			'Abi',
			'AbiParameter',
			'Address',
			'ContractFunctionArgs',
			'ContractFunctionName',
			'ContractFunctionParameters',
			'Hash',
			'Hex',
			// viem's words for what took a transaction's place, which two of a
			// transaction's reasons are
			'ReplacementReason',
			'TransactionReceipt'
		]
	},
	// Through the chain's client itself, where wagmi's own drops a block's
	// hash, merges calls its own way or throws for a mined revert
	'viem/actions': {
		runs: [
			'getBalance',
			'getCode',
			'getTransactionCount',
			'multicall',
			'waitForTransactionReceipt'
		],
		types: []
	},
	'@wagmi/core': {
		// The three errors are wagmi's own for a wallet that can't sign what it
		// is asked to, which a flow refuses a step with: the ones wagmi's write
		// would throw a moment later, so the app is handed one class either way
		runs: [
			'ConnectorAccountNotFoundError',
			'ConnectorChainMismatchError',
			'ConnectorNotConnectedError',
			'estimateGas',
			'getBalance',
			'getBlock',
			'getBlockNumber',
			'getBytecode',
			'getClient',
			'getTransaction',
			'getTransactionCount',
			'getTransactionReceipt',
			'readContract',
			'readContracts',
			'simulateContract',
			'writeContract'
		],
		types: [
			'Config',
			'GetBalanceParameters',
			'GetBalanceReturnType',
			'GetBytecodeParameters',
			'GetBytecodeReturnType',
			'ReadContractParameters',
			'ReadContractReturnType',
			'ReadContractsParameters',
			'ReadContractsReturnType',
			'SimulateContractParameters',
			'SimulateContractReturnType',
			'WriteContractParameters'
		]
	}
};

/** What `source` imports from packages: each name as the package has it, and whether only its type */
export function takenFromPackages(source: string): { from: string; name: string; type: boolean }[] {
	const imports = withoutComments(source).matchAll(
		/\bimport\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'".#][^'"]*)['"]/g
	);
	return [...imports].flatMap(([, allTypes, names, from]) =>
		names!
			.split(',')
			.map((name) => name.trim())
			.filter((name) => name !== '')
			.map((name) => ({
				from: from!,
				name: name.replace(/^type\s+/, '').split(/\s+as\s+/)[0]!,
				type: allTypes !== undefined || name.startsWith('type ')
			}))
	);
}

/** The specifiers in `source` that reach outside the layer and its packages */
export function outsideTheLayer(source: string): string[] {
	return specifiers(source).filter((specifier) => {
		// Its own files are beside each other: no path climbs out
		if (specifier.startsWith('./')) return false;
		return !PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`));
	});
}

describe('outsideTheLayer (the scan itself)', () => {
	it('lets through the layer’s own files and its packages, subpaths included', () => {
		const source = [
			"import { untrack } from 'svelte';",
			"import { SvelteMap } from 'svelte/reactivity';",
			"import { readContract } from '@wagmi/core';",
			"import type { Abi } from 'viem';",
			"import { config } from './config.js';"
		].join('\n');
		expect(outsideTheLayer(source)).toEqual([]);
	});

	it('finds an import of the app, of SvelteKit, of another package, and a path that climbs out', () => {
		const source = [
			"import { BLOCK_TIME_MS } from '#lib/utils/timing.js';",
			"import { page } from '$app/state';",
			"import { request } from 'graphql-request';",
			"import { wallet } from '../state/index.js';",
			"import { sveltekit } from 'svelte-kit';"
		].join('\n');
		expect(outsideTheLayer(source)).toEqual([
			'#lib/utils/timing.js',
			'$app/state',
			'graphql-request',
			'../state/index.js',
			'svelte-kit'
		]);
	});
});

describe('takenFromPackages (the scan itself)', () => {
	it('names what is imported as the package has it, and tells a type from a function', () => {
		const source = [
			"import { getBalance as sendGetBalance, type Config } from '@wagmi/core';",
			"import type {\n\tAbi,\n\tAddress\n} from 'viem';",
			"import { multicall } from 'viem/actions';",
			"// import { getBlock } from '@wagmi/core';",
			"import { config } from './config.js';"
		].join('\n');
		expect(takenFromPackages(source)).toEqual([
			{ from: '@wagmi/core', name: 'getBalance', type: false },
			{ from: '@wagmi/core', name: 'Config', type: true },
			{ from: 'viem', name: 'Abi', type: true },
			{ from: 'viem', name: 'Address', type: true },
			{ from: 'viem/actions', name: 'multicall', type: false }
		]);
	});
});

describe('the web3state layer and the app', () => {
	it('imports nothing of the app', () => {
		const found = sources(LAYER).flatMap((file) =>
			outsideTheLayer(readFileSync(file, 'utf8')).map((specifier) => `${file}: ${specifier}`)
		);
		expect(found).toEqual([]);
	});

	it('takes from the packages it shares with the app what the table lists, and nothing else', () => {
		const taken: typeof TAKEN = {};
		for (const file of sources(LAYER)) {
			for (const { from, name, type } of takenFromPackages(readFileSync(file, 'utf8'))) {
				const of = (taken[from] ??= { runs: [], types: [] });
				const list = type ? of.types : of.runs;
				if (!list.includes(name)) list.push(name);
			}
		}
		for (const of of Object.values(taken)) {
			of.runs.sort();
			of.types.sort();
		}
		expect(taken).toEqual(TAKEN);
	});

	// A module taken whole names nothing the table could list
	it('imports from a package by name: no module whole, and none loaded as it is needed', () => {
		const whole = sources(LAYER).flatMap((file) => {
			const code = withoutComments(readFileSync(file, 'utf8'));
			return [
				...code.matchAll(
					/\bimport\s+(?:type\s+)?(?:\*|\w+\s*(?:,|from))[^;]*?['"]([^'".#][^'"]*)['"]/g
				),
				...code.matchAll(/\bimport\s*\(\s*['"]([^'".#][^'"]*)['"]/g),
				...code.matchAll(/\bexport\s[^;]*?\bfrom\s*['"]([^'".#][^'"]*)['"]/g)
			].map((match) => `${file}: ${match[1]}`);
		});
		expect(whole).toEqual([]);
	});
});
