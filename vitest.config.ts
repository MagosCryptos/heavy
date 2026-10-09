import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'path';

export default defineConfig({
	plugins: [svelte({ hot: false })],
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}', 'tests/**/*.{test,spec}.{js,ts}'],
		environment: 'jsdom',
		globals: true,
		setupFiles: ['./tests/setup.ts'],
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
