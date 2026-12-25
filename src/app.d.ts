// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** Inlined at build time from src/config/buildInfo.ts (see vite.config.ts) */
	const __BUILD_INFO__: import('./config/buildInfo').BuildInfo;

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

// The app's words for the kinds of data a transaction changes, told to the
// web3state layer, which names none of its own (../web3state-svelte/src/invalidation.ts)
declare module 'web3state-svelte' {
	interface Register {
		tag: import('#lib/types/index.js').DataTag;
	}
}

export {};
