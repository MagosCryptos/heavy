import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, withoutComments } from './sources';

/**
 * The app reads the chain through the web3state layer's `readContract`,
 * `readContracts`, `getBalance`, `getBytecode` and `simulateRead`
 * (`#lib/web3state/index.js`), which answer a call by the call for a block,
 * so two readers that make the same call hold one answer, and make it at the
 * block the other reads are made at. A reader that took wagmi's own, or
 * viem's, would send its request apart from everyone else's, at `latest`, and
 * could show another answer for a block. It sends through the layer too: the
 * `writeContract` a transaction hands its `send` (`WriteContract`), which simulates a call
 * first and pins the transaction's chain, where theirs hand it to the wallet
 * unchecked.
 */
const isTheLayers = (name: string) =>
	/^(?:(?:send|write|deploy)\w*(?:Transaction|Calls|Contract)(?:Sync)?|(?:read|simulate)Contracts?|multicall|getBalance|getBytecode|getCode)$/.test(
		name
	);

// Where the functions that read and send come from, at whatever subpath
const LIBRARY = String.raw`['"](?:@wagmi/core|wagmi|viem/actions)(?:/[^'"]*)?['"]`;
const TAKEN = new RegExp(
	String.raw`\b(?:import|export)\s+(?!type\b)([^'";]*?)\s*\bfrom\s*${LIBRARY}`,
	'g'
);
const LOADED = new RegExp(String.raw`\bimport\s*\(\s*${LIBRARY}`, 'g');
// A client's own method, and what a wallet's provider is asked to send with
const METHOD = /\.\s*(\w+)\s*(?:<[^>()]*>)?\s*\(/g;
const REQUEST = /['"`]((?:eth|wallet)_send\w+)['"`]/g;

/** Every function `source` takes from wagmi's or viem's actions, by the name it has there */
export function takenFromTheLibraries(source: string): string[] {
	return [...withoutComments(source).matchAll(TAKEN)].flatMap(([, clause]) =>
		clause!
			.replace(/[{}]/g, '')
			.split(',')
			.map((name) => name.trim())
			.filter((name) => name !== '' && !name.startsWith('type '))
			.map((name) => name.split(/\s+as\s+/)[0]!)
	);
}

/**
 * What the app takes from wagmi's and viem's actions beside the layer, all of
 * it: none is a value of the chain that a page shows or a recipe acts on,
 * which is what the layer reads. A function that is not listed here fails
 * the test, so taking one more is a decision: the stake recipe read the
 * proxy's code, Safe detection made a raw call and a permit took the block's
 * time with wagmi's own until 2026-12-24, each at `latest`, apart from the
 * reads made beside it.
 */
const BESIDE_THE_LAYER: Record<string, string[]> = {
	// Makes the config the layer is told
	'src/lib/internals/web3/config.ts': ['createConfig'],
	// The wallet's connection: who is connected, on which chain
	'src/lib/state/account/wallet.svelte.ts': ['getAccount', 'watchAccount', 'disconnect'],
	// A check of the node itself, whose failure is its answer: the layer would
	// share one answer for a block and ask again by itself
	'src/lib/state/sources/rpcHealth.svelte.ts': ['getBlockNumber'],
	// A transaction by its hash, asked of the wallet's own node: no state of a block
	'src/lib/internals/web3/wallet/sentTransaction.ts': ['getConnectorClient', 'getTransaction'],
	// Whether the chain holds a transaction of a hash, mined or waiting
	'src/lib/internals/web3/wallet/safe.ts': ['getTransaction'],
	// A signature, which the wallet makes
	'src/lib/internals/recipes/permit.ts': ['signTypedData'],
	// No function: the classes of wagmi's errors for a wallet that can't sign,
	// which a failure is told by, to be said in the app's words
	'src/lib/internals/recipes/errors.ts': [
		'ConnectorAccountNotFoundError',
		'ConnectorChainMismatchError',
		'ConnectorNotConnectedError'
	]
};

/**
 * What `source` reads the chain or sends with past the layer: a function of
 * wagmi's or viem's by its name, everything of theirs (`*`) where it takes a
 * module whole, a client's method, a request to a provider
 */
export function callsPastTheLayer(source: string): string[] {
	const code = withoutComments(source);
	const taken = [...code.matchAll(TAKEN)].flatMap(([, clause]) =>
		clause!.startsWith('*')
			? ['*']
			: clause!
					.replace(/[{}]/g, '')
					.split(',')
					.map((name) => name.trim().split(/\s+as\s+/)[0]!)
					.filter(isTheLayers)
	);
	return [
		...taken,
		...[...code.matchAll(LOADED)].map(() => '*'),
		...[...code.matchAll(METHOD)].map((match) => match[1]!).filter(isTheLayers),
		...[...code.matchAll(REQUEST)].map((match) => match[1]!)
	];
}

describe('callsPastTheLayer (the scan itself)', () => {
	it.each([
		["import { getTransactionReceipt, readContract } from '@wagmi/core';", ['readContract']],
		[
			"import {\n\treadContracts as batch,\n\ttype Config\n} from '@wagmi/core';",
			['readContracts']
		],
		["import { writeContract, sendCalls } from '@wagmi/core';", ['writeContract', 'sendCalls']],
		["import { deployContract } from '@wagmi/core/actions';", ['deployContract']],
		["import { getTransaction, sendRawTransaction } from 'viem/actions';", ['sendRawTransaction']],
		["export { getBalance } from 'wagmi/actions';", ['getBalance']],
		["import { getBytecode } from '@wagmi/core';", ['getBytecode']],
		['const code = await client.getCode({ address });', ['getCode']],
		["import * as wagmi from '@wagmi/core';", ['*']],
		["export * from 'viem/actions';", ['*']],
		["const { sendTransaction } = await import('@wagmi/core');", ['*']],
		['const hash = await client.sendTransaction({ to, value });', ['sendTransaction']],
		['await client\n\t.readContract<typeof abi>({ abi, address });', ['readContract']],
		["await provider.request({ method: 'eth_sendTransaction', params });", ['eth_sendTransaction']]
	])('finds what goes past it in %s', (source, found) => {
		expect(callsPastTheLayer(source)).toEqual(found);
	});

	it.each([
		"import { readContract, type WriteContract } from '#lib/web3state/index.js';",
		"import { getAccount, watchAccount, type Config } from '@wagmi/core';",
		"import type { WriteContractParameters, writeContract } from '@wagmi/core';",
		"// import { writeContract } from '@wagmi/core';",
		'const hash = await writeContract({ address, abi, functionName });',
		"await provider.request({ method: 'eth_accounts' });"
	])('leaves %s', (source) => {
		expect(callsPastTheLayer(source)).toEqual([]);
	});
});

describe('takenFromTheLibraries (the scan itself)', () => {
	it.each([
		["import { getBlock, signTypedData } from '@wagmi/core';", ['getBlock', 'signTypedData']],
		[
			"import {\n\tcall as rawCall,\n\ttype Config\n} from '@wagmi/core';\nimport { getCode } from 'viem/actions';",
			['call', 'getCode']
		],
		["import type { Config } from '@wagmi/core';", []],
		[
			"import { readContract } from '#lib/web3state/index.js';\nimport { parseAbi } from 'viem';",
			[]
		]
	])('finds what %s takes', (source, found) => {
		expect(takenFromTheLibraries(source)).toEqual(found);
	});
});

describe('reads of the chain and what is sent', () => {
	it('go through the web3state layer, outside it', () => {
		const found = sources('src')
			.filter((file) => !file.startsWith('src/lib/web3state/'))
			.flatMap((file) =>
				callsPastTheLayer(readFileSync(file, 'utf8')).map((name) => `${file}: ${name}`)
			);
		expect(found).toEqual([]);
	});

	it('are all the app takes from wagmi and viem beside it, but what the table lists', () => {
		const taken = Object.fromEntries(
			sources('src')
				.filter((file) => !file.startsWith('src/lib/web3state/'))
				.map((file) => [file, takenFromTheLibraries(readFileSync(file, 'utf8'))] as const)
				.filter(([, names]) => names.length > 0)
		);
		expect(taken).toEqual(BESIDE_THE_LAYER);
	});
});
