// CodeceptJS against the built app, served by the same static server as
// tests/e2e. The journeys run on Sepolia only (no journey runs on mainnet, the
// user's rule): run from the repo root after `bun run build:sepolia`
// (build-sepolia/, on its own port, so it is never served the mainnet build/).
//   E2E_PREFIX=/ipfs/bafytest selects the path-gateway copy of the app.
// Pages are opened with a leading slash (I.amOnPage('/earn/')): the helper joins
// the base URL and the path, so a base URL ending in '/' makes '//earn/', which
// the app shows as the dashboard.
// The codeceptjs-mcp server in .mcp.json reads this file too (CODECEPTJS_CONFIG).
// JavaScript, and the helper named without its .ts: CodeceptJS (4.2.12) compiles a
// .ts config or helper with typescript.transpileModule, which TypeScript 7 does
// not have. It asks for AppHelper.js instead, and tsx (`require`, below) answers
// with the .ts file, as it does for the journeys.

import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';

// The chain tests/e2e/wallet.ts reads its .env from, for the helper and the
// journeys, which load after this file
process.env.E2E_CHAIN = 'sepolia';
const PORT = 4174;
const BUILD = 'build-sepolia';
const ORIGIN = `http://localhost:${PORT}`;

/** @type {import('child_process').ChildProcess | undefined} */
let server;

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
	// Journeys only: whole visits through the app, so a scenario that jumps to a
	// page does not slip in beside them. journeys/ holds the one mainnet journey
	// still to be moved here (the Safe tour), which nothing runs
	tests: './sepolia/**/*_test.ts',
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
		AppHelper: { require: './helpers/AppHelper' }
	},
	include: {},
	// Playwright's webServer has no counterpart here: serve the build if nobody does
	async bootstrap() {
		if (await isUp()) return;
		if (!existsSync(`${BUILD}/index.html`)) {
			throw new Error(`No ${BUILD}/: run \`bun run build:sepolia\` first`);
		}
		server = spawn('node', ['tests/e2e/server.mjs', BUILD, String(PORT)], { stdio: 'ignore' });
		for (let i = 0; i < 50 && !(await isUp()); i++) await new Promise((r) => setTimeout(r, 100));
	},
	teardown() {
		server?.kill();
	}
};
