import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'path';

export default defineConfig({
	// The app's config is vite.config.ts, which this one doesn't extend; without
	// configFile: false the plugin looks for a svelte.config.js (Kit 3 has none)
	// and prints "no Svelte config found" on every run
	plugins: [svelte({ configFile: false })],
	define: {
		// Fixed, so no test depends on the checkout it runs in
		__BUILD_INFO__: JSON.stringify({
			version: '0.0.1',
			appCommit: '5b39091',
			contractsCommit: 'c8a5a4ee2e9dc024905856b6698a77d849c68c7e'
		})
	},
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}', 'tests/**/*.{test,spec}.{js,ts}'],
		environment: 'jsdom',
		// The default forks pool builds a fresh jsdom for each of the ~80
		// files, which was over half the run time. vmThreads keeps per-file
		// isolation in a VM context and runs the suite about 3x faster.
		pool: 'vmThreads',
		globals: true,
		// Its modules hold runes, which the Svelte plugin compiles only in what
		// Vitest transforms, and a test's mocks (of viem, of wagmi) must reach
		// what it imports
		server: { deps: { inline: ['web3state-svelte'] } },
		setupFiles: ['./tests/setup.ts'],
		// Without an include list, coverage counts only files some test
		// imports, so untested pages vanish from the report, and it counts
		// the test mocks too.
		coverage: {
			include: ['src/**/*.{ts,svelte}'],
			exclude: ['src/lib/internals/abi/**', 'src/**/*.d.ts']
		},
		// #lib resolves through the package.json "imports" field, which Vite
		// reads natively. The $app modules come from the sveltekit() plugin,
		// which this config doesn't load, so tests alias them to mocks.
		alias: {
			'$app/state': path.resolve('./tests/mocks/app-state.ts'),
			'$app/navigation': path.resolve('./tests/mocks/app-navigation.ts'),
			'$app/paths': path.resolve('./tests/mocks/app-paths.ts'),
			'$app/env/public': path.resolve('./tests/mocks/app-env-public.ts')
		}
	},
	resolve: {
		conditions: ['browser']
	}
});
