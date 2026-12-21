import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, withoutComments } from './sources';

/**
 * The app reads the chain through the web3state layer's `readContract`,
 * `readContracts`, `getBalance` and `simulateRead` (`#lib/web3state/index.js`),
 * which answer a call by the call for a block, so two readers that make the
 * same call hold one answer. A reader that took wagmi's own, or viem's, would
 * send its request apart from everyone else's, and could show another answer
 * for a block. It sends through the layer's `writeContract` too, which
 * simulates a call first and pins its chain, where theirs hand it to the
 * wallet unchecked.
 */
const isTheLayers = (name: string) =>
	/^(?:(?:send|write|deploy)\w*(?:Transaction|Calls|Contract)(?:Sync)?|(?:read|simulate)Contracts?|multicall|getBalance)$/.test(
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
		"import { readContract, writeContract } from '#lib/web3state/index.js';",
		"import { getAccount, watchAccount, type Config } from '@wagmi/core';",
		"import type { WriteContractParameters, writeContract } from '@wagmi/core';",
		"// import { writeContract } from '@wagmi/core';",
		'const hash = await writeContract({ address, abi, functionName });',
		"await provider.request({ method: 'eth_accounts' });"
	])('leaves %s', (source) => {
		expect(callsPastTheLayer(source)).toEqual([]);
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
});
