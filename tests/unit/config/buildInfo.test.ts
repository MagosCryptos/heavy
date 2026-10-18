import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildVersionName, readBuildInfo } from '../../../src/config/buildInfo.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();

describe('readBuildInfo', () => {
	it("reads the package version, the app's commit and the submodule's pin", () => {
		const info = readBuildInfo();

		expect(info.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
		expect(info.appCommit).toBe(git('rev-parse', '--short', 'HEAD'));
		// The pin recorded in the app's tree, not wherever the submodule's
		// checkout happens to be
		const [, , pin] = git('ls-tree', 'HEAD', 'submodules/bold').split(/\s+/);
		expect(info.contractsCommit).toBe(pin);
		expect(info.contractsCommit).toMatch(/^[0-9a-f]{40}$/);
	});

	it('has no commits outside a git checkout', () => {
		const dir = mkdtempSync(join(tmpdir(), 'heavy-build-'));
		try {
			writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.2.3' }));
			expect(readBuildInfo(dir)).toEqual({
				version: '1.2.3',
				appCommit: null,
				contractsCommit: null
			});
		} finally {
			unlinkSync(join(dir, 'package.json'));
			rmdirSync(dir);
		}
	});
});

// Kit stamps the build's time into every page and _app/version.json unless it
// is given a name, so the same commit builds to different HTML. Check the
// whole thing with two builds and `diff -r` (README, Deploying).
describe('buildVersionName', () => {
	it('is the app’s commit, the same for every build of it', () => {
		const { appCommit } = readBuildInfo();
		expect(buildVersionName({ appCommit })).toBe(appCommit);
		expect(buildVersionName({ appCommit })).toBe(buildVersionName({ appCommit }));
	});

	it('leaves Kit’s own name outside a git checkout, where nothing else tells builds apart', () => {
		expect(buildVersionName({ appCommit: null })).toBeUndefined();
	});
});
