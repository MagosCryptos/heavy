import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';
import { cspDirectives, telemetryScriptHashes } from './src/config/csp.ts';

export default defineConfig(async ({ mode }) => ({
	plugins: [
		sveltekit({
			// Consult https://svelte.dev/docs/kit/integrations
			// for more information about preprocessors
			preprocess: vitePreprocess(),

			// The app ships as static files in build/ (see the page options in
			// src/routes/+layout.ts). Every known route is prerendered; 404.html is
			// an app shell for any other URL, which hosts serve for missing paths,
			// so the app's own error page renders there.
			adapter: adapter({ fallback: '404.html' }),

			// A <meta> CSP in every page: see src/config/csp.ts
			csp: {
				mode: 'hash',
				directives: cspDirectives(
					loadEnv(mode, process.cwd(), 'PUBLIC_'),
					await telemetryScriptHashes()
				)
			}
		})
	]
}));
