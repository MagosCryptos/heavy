import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

/**
 * What a fresh checkout needs, written down: the Node and Bun it runs on, and
 * a wait before bun installs a just-published version. Without `engines`,
 * .npmrc's engine-strict does nothing.
 */

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
	packageManager?: string;
	engines?: { node?: string; bun?: string };
	scripts: Record<string, string>;
};

describe('package.json', () => {
	it('names the Node and Bun it needs, and the Bun it is developed on', () => {
		expect(pkg.engines?.node).toMatch(/\d+\.\d+\.\d+/);
		expect(pkg.engines?.bun).toMatch(/^>=\d+\.\d+\.\d+$/);
		const pinned = /^bun@(\d+\.\d+\.\d+)$/.exec(pkg.packageManager ?? '')?.[1];
		expect(pinned, 'packageManager').toBeDefined();
		// The oldest Bun allowed is the one it is pinned to
		expect(pkg.engines?.bun).toBe(`>=${pinned}`);
	});

	it('has one script that runs the gates, in order', () => {
		expect(pkg.scripts.verify).toBe(
			'bun run check && bun run lint && bun run test:run && bun run build'
		);
	});
});

describe('bunfig.toml', () => {
	it('waits at least a day before installing a new release', () => {
		const age = /^\s*minimumReleaseAge\s*=\s*(\d+)\s*$/m.exec(readFileSync('bunfig.toml', 'utf8'));
		expect(Number(age?.[1])).toBeGreaterThanOrEqual(24 * 60 * 60);
	});
});
