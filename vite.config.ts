import { resolve } from 'path';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';
import { cspDirectives, telemetryScriptHashes } from './src/config/csp.ts';
import { contractAddressCheck } from './src/config/addresses.ts';
import { buildVersionName, readBuildInfo } from './src/config/buildInfo.ts';

export default defineConfig(async ({ mode }) => {
	const env = loadEnv(mode, process.cwd(), 'PUBLIC_');
	const buildInfo = readBuildInfo();
	const versionName = buildVersionName(buildInfo);
	const outDir = mode === 'sepolia' ? 'build-sepolia' : 'build';
	return {
		// The version and commits the About modal shows
		define: { __BUILD_INFO__: JSON.stringify(buildInfo) },
		resolve: {
			alias: [
				// The Safe apps provider is CommonJS, so its require() of the SDK
				// took the SDK's CommonJS build, and that one viem's: a second viem,
				// a 722 kB chunk beside the app's own. The SDK's ES build shares the
				// app's viem. (AppKit loads the two only inside a Safe app's frame,
				// where the app shows FramedNotice and starts no wallet.)
				{
					find: /^@safe-global\/safe-apps-sdk$/,
					replacement: resolve(
						process.cwd(),
						'node_modules/@safe-global/safe-apps-sdk/dist/esm/index.js'
					)
				}
			]
		},
		plugins: [
			// Stops the build if a contract address in .env isn't the protocol's
			contractAddressCheck(env),
			sveltekit({
				// Consult https://svelte.dev/docs/kit/integrations
				// for more information about preprocessors
				preprocess: vitePreprocess(),

				// The app ships as static files in build/ (see the page options in
				// src/routes/+layout.ts), or build-sepolia/ for the Sepolia build
				// (`--mode sepolia`, which reads .env.sepolia over .env). Every known
				// route is prerendered; 404.html is an app shell for any other URL,
				// which hosts serve for missing paths, so the app's own error page
				// renders there.
				adapter: adapter({ pages: outDir, assets: outDir, fallback: '404.html' }),

				// The same commit builds to the same files (and IPFS CID): see
				// buildVersionName
				...(versionName ? { version: { name: versionName } } : {}),

				// A <meta> CSP in every page: see src/config/csp.ts
				csp: {
					mode: 'hash',
					directives: cspDirectives(env, await telemetryScriptHashes())
				}
			})
		]
	};
});
