// Browser tests against the built app (build/), served at the root and
// under /ipfs/bafytest/ the way an IPFS path gateway serves it. Reads go to
// the .env RPC and subgraph; the test wallet records transactions and
// sends nothing. Run `bun run build` first, then `bun run e2e`.

import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
	testDir: '.',
	testMatch: '*.e2e.ts',
	outputDir: 'test-results',
	// The .env RPC rate-limits parallel bursts
	workers: 2,
	// One more try for a live RPC's hiccup; a test that needs it is reported flaky
	retries: 1,
	timeout: 120_000,
	expect: { timeout: 40_000 },
	reporter: [['list']],
	use: {
		// The system Chrome: no browser download
		channel: 'chrome',
		headless: true,
		viewport: { width: 1280, height: 900 }
	},
	projects: [
		{ name: 'root', use: { baseURL: `http://localhost:${PORT}/` } },
		{ name: 'ipfs', use: { baseURL: `http://localhost:${PORT}/ipfs/bafytest/` } }
	],
	webServer: {
		command: `node tests/e2e/server.mjs build ${PORT}`,
		url: `http://localhost:${PORT}/`,
		reuseExistingServer: true,
		cwd: '../..'
	}
});
