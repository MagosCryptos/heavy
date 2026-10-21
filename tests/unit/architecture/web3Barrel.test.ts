import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join, normalize } from 'path';
import { sources } from './sources';

/**
 * `internals/web3/index.ts` is how the app reaches the chain and the wallet,
 * and the module tests mock as "the chain". 50 files imported it while 32
 * imported its members directly, 19 of them both, so a test that mocked the
 * barrel could not tell which code it reached. A name the barrel exports is
 * imported from the barrel by whatever is outside `web3/`; what the
 * deployment is (`env.ts`) is not in the barrel and is imported from there.
 */
const WEB3 = 'src/lib/internals/web3';

/** Each name the barrel exports, with the member file it comes from */
function barrelExports(): Map<string, string> {
	const barrel = readFileSync(`${WEB3}/index.ts`, 'utf8');
	const exported = new Map<string, string>();
	for (const match of barrel.matchAll(/export\s*\{([^}]*)\}\s*from\s*'\.\/([^']+)'/g)) {
		for (const name of match[1]!.split(',')) {
			const bare = name.replace('type ', '').trim();
			if (bare) exported.set(bare, join(WEB3, match[2]!));
		}
	}
	return exported;
}

describe('internals/web3/index.ts', () => {
	it('exports a good many names, from more than one member', () => {
		const exported = barrelExports();
		expect(exported.size).toBeGreaterThan(10);
		expect(new Set(exported.values()).size).toBeGreaterThan(3);
	});

	it('is where code outside web3/ imports the names it exports from', () => {
		const exported = barrelExports();
		const violations: string[] = [];

		for (const file of sources('src')) {
			if (file.startsWith(`${WEB3}/`)) continue;
			const source = readFileSync(file, 'utf8');
			for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'([^']+)'/g)) {
				const specifier = match[2]!;
				const path = specifier.startsWith('#lib/')
					? join('src/lib', specifier.slice('#lib/'.length))
					: specifier.startsWith('.')
						? normalize(join(dirname(file), specifier))
						: null;
				if (path === null || !path.startsWith(`${WEB3}/`) || path === `${WEB3}/index.js`) continue;
				for (const name of match[1]!.split(',')) {
					const bare = name.replace('type ', '').trim().split(' as ')[0]!.trim();
					const member = exported.get(bare);
					if (member && path.replace(/\.js$/, '') === member.replace(/\.js$/, '')) {
						violations.push(`${file} imports ${bare} from ${specifier}`);
					}
				}
			}
		}

		expect(violations).toEqual([]);
	});
});
