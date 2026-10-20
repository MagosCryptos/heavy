import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources, specifiers } from './sources';

/**
 * The wallet stack (AppKit, its adapter, WalletConnect and the Coinbase/Base
 * SDKs) is the heaviest thing the app loads, so `wallet/walletStack.ts` fetches
 * `wallet/appkit.ts` on demand, on Connect or at startup for a remembered
 * connection. A static import of it from anywhere else would put the stack
 * back in the first page's bundle.
 */

const APPKIT = 'src/lib/internals/web3/wallet/appkit';
const WALLET_STACK = 'src/lib/internals/web3/wallet/walletStack.ts';

/** Whether `specifier`, written in `file`, names the appkit module */
function namesAppkit(file: string, specifier: string): boolean {
	const path = specifier.startsWith('#lib/')
		? join('src/lib', specifier.slice('#lib/'.length))
		: specifier.startsWith('.')
			? normalize(join(dirname(file), specifier))
			: null;
	return path !== null && path.replace(/\.(js|ts)$/, '') === APPKIT;
}

describe('the wallet stack', () => {
	it('is imported by walletStack.ts alone', () => {
		const importers = sources('src').filter((file) =>
			specifiers(readFileSync(file, 'utf8')).some((specifier) => namesAppkit(file, specifier))
		);

		expect(importers).toEqual([WALLET_STACK]);
	});

	it('is imported by walletStack.ts as a type or on demand, never as a value', () => {
		const code = readFileSync(WALLET_STACK, 'utf8');
		const staticValueImport =
			/^\s*(?:import\s+(?!type\b)[^;]*?|export\s+[^;]*?)from\s*['"]\.\/appkit\.js['"]/m;

		expect(code).toMatch(/import\(\s*['"]\.\/appkit\.js['"]\s*\)/);
		expect(code).not.toMatch(staticValueImport);
	});
});
