import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources';

/**
 * The app reads the chain through the web3state layer's `readContract`,
 * `readContracts` and `getBalance` (`#lib/web3state/index.js`), which answer a
 * call by the call for a block, so two readers that make the same call hold
 * one answer. A reader that imported wagmi's own would send its request apart
 * from everyone else's, and could show another answer for a block. It sends
 * through the layer's `writeContract` too, which simulates a call first and
 * pins its chain, where wagmi's own hands it to the wallet unchecked.
 */
const THE_LAYERS = [
	'readContract',
	'readContracts',
	'getBalance',
	'writeContract',
	'writeContractSync',
	'sendTransaction',
	'sendTransactionSync'
];

/** The reads and the sending `source` takes from wagmi itself */
export function callsPastTheLayer(source: string): string[] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@wagmi\/core['"]/g)].flatMap(
		(match) =>
			match[1]!
				.split(',')
				.map((name) => name.trim().split(/\s+as\s+/)[0]!)
				.filter((name) => THE_LAYERS.includes(name))
	);
}

describe('callsPastTheLayer (the scan itself)', () => {
	it('finds a read or a write imported from wagmi, renamed or not, beside what may come from it', () => {
		const source = [
			"import { getTransactionReceipt, readContract } from '@wagmi/core';",
			"import {\n\treadContracts as batch,\n\ttype Config\n} from '@wagmi/core';",
			"import { getBalance } from '#lib/web3state/index.js';",
			"import { writeContract } from '@wagmi/core';"
		].join('\n');
		expect(callsPastTheLayer(source)).toEqual(['readContract', 'readContracts', 'writeContract']);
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
