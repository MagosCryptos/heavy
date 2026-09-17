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
		alias: {
			$lib: path.resolve('./src/lib'),
			'$app/stores': path.resolve('./tests/mocks/app-stores.ts'),
			'$app/state': path.resolve('./tests/mocks/app-state.ts'),
			'$app/navigation': path.resolve('./tests/mocks/app-navigation.ts'),
			'$app/paths': path.resolve('./tests/mocks/app-paths.ts'),
			'$env/static/public': path.resolve('./tests/mocks/env-static-public.ts'),
			'$env/dynamic/public': path.resolve('./tests/mocks/env-dynamic-public.ts')
		}
	},
	resolve: {
		conditions: ['browser']
	}
});
