import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Branch symbols come from BRANCHES and the native-ETH branch from
 * isWethBranch (web3/env.ts). Ten modules used to keep their own symbol
 * list, two pages their own symbol-to-id map, and the ETH branch was told
 * apart by id in some places and by symbol in others.
 */

// The build-time address check runs before the app's env module exists, and
// the V2-Legacy code works on its own fixed mainnet deployment
const EXEMPT = new Set([
	'src/lib/internals/web3/env.ts',
	'src/config/addresses.ts',
	'src/lib/transactions/flows/legacy.ts'
]);

const PATTERNS: [string, RegExp][] = [
	['a symbol list', /\[\s*'ETH',\s*'WSTETH',\s*'RETH'\s*\]/],
	['a symbol-to-id map', /\{\s*ETH:\s*0,/],
	['the ETH branch by id', /branchId\s*[!=]==\s*0\b/],
	['the ETH branch by symbol', /[sS]ymbol\s*[!=]==\s*'ETH'/]
];

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return name === 'abi' ? [] : sources(path);
		return /\.(ts|svelte)$/.test(name) ? [path] : [];
	});
}

describe('branch registry', () => {
	it('is the only place that knows the branches', () => {
		const found: string[] = [];
		for (const file of sources('src')) {
			if (EXEMPT.has(file)) continue;
			const lines = readFileSync(file, 'utf8').split('\n');
			lines.forEach((line, i) => {
				for (const [what, pattern] of PATTERNS) {
					if (pattern.test(line)) found.push(`${file}:${i + 1} ${what}`);
				}
			});
		}
		expect(found).toEqual([]);
	});
});
