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

export {};
