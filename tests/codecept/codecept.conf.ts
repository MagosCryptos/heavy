// CodeceptJS against the built app (build/), served by the same static server
// as tests/e2e. Run from the repo root, after `bun run build`:
//   E2E_PREFIX=/ipfs/bafytest selects the path-gateway copy of the app.
// Pages are opened with a leading slash (I.amOnPage('/earn/')): the helper joins
// the base URL and the path, so a base URL ending in '/' makes '//earn/', which
// the app shows as the dashboard.
// The codeceptjs-mcp server in .mcp.json reads this file too (CODECEPTJS_CONFIG).

import { spawn, type ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';

const PORT = 4173;
const ORIGIN = `http://localhost:${PORT}`;

let server: ChildProcess | undefined;

const isUp = () =>
	fetch(ORIGIN).then(
		() => true,
		() => false
	);

export const config = {
	name: 'heavy',
	// Imports, not globals (`locate` from 'codeceptjs'): Feature, Scenario and After
	// still come from Mocha, and the globals are deprecated in 4.x
	noGlobals: true,
	// Journeys only: whole visits through the app, one directory so a scenario
	// that jumps to a page does not slip in beside them
	tests: './journeys/**/*_test.ts',
	// Absolute: the MCP server resolves a relative one against its working directory
	output: join(process.cwd(), 'tests/codecept/output'),
	require: ['tsx/esm'],
	helpers: {
		Playwright: {
			url: `${ORIGIN}${process.env.E2E_PREFIX ?? ''}`,
			// The system Chrome, as tests/e2e: no browser download
			browser: 'chromium',
			channel: 'chrome',
			show: false
		},
		// After Playwright: its _before needs the page Playwright opened
		AppHelper: { require: './helpers/AppHelper.ts' }
	},
	include: {},
	// Playwright's webServer has no counterpart here: serve build/ if nobody does
	async bootstrap() {
		if (await isUp()) return;
		if (!existsSync('build/index.html')) {
			throw new Error('No build/: run `bun run build` first');
		}
		server = spawn('node', ['tests/e2e/server.mjs', 'build', String(PORT)], { stdio: 'ignore' });
		for (let i = 0; i < 50 && !(await isUp()); i++) await new Promise((r) => setTimeout(r, 100));
	},
	teardown() {
		server?.kill();
	}
};
