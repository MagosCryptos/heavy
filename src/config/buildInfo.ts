// What the About modal says about this build: the app's version, the commit
// it was built from, and the protocol commit the submodule pins (the
// contracts the addresses and ABIs come from). vite.config.ts reads it at
// build time and inlines it as __BUILD_INFO__.

import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { resolve } from 'path';

export interface BuildInfo {
	version: string;
	/** Short hash of the app's commit; null when the build isn't in a git checkout */
	appCommit: string | null;
	/** Full hash of the protocol commit submodules/bold is pinned to */
	contractsCommit: string | null;
}

function git(root: string, args: string[]): string | null {
	try {
		return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim() || null;
	} catch {
		return null;
	}
}

/**
 * SvelteKit's version name, which lands in every prerendered page and in
 * _app/version.json. Left to itself Kit uses the build's timestamp, so the
 * same commit gives HTML that differs build to build, and a different IPFS
 * CID. The app's commit names the build instead; undefined (Kit's default)
 * outside a git checkout, where nothing else tells two builds apart.
 */
export function buildVersionName(info: Pick<BuildInfo, 'appCommit'>): string | undefined {
	return info.appCommit ?? undefined;
}

export function readBuildInfo(root = process.cwd()): BuildInfo {
	const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
		version: string;
	};
	return {
		version,
		appCommit: git(root, ['rev-parse', '--short', 'HEAD']),
		// The gitlink in the app's own tree, so it holds without the
		// submodule checked out
		contractsCommit: git(root, ['rev-parse', 'HEAD:submodules/bold'])
	};
}
