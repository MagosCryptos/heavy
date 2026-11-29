// A Web3Value reads itself while something shows it: an effect that reads
// it, as a page's template does. A test shows it the same way.

import { flushSync } from 'svelte';

/** Reads `read` in an effect, as a page that shows it would, until the stop it returns */
export function show(read: () => unknown): () => void {
	const stop = $effect.root(() => {
		$effect(() => void read());
	});
	flushSync();
	return () => {
		stop();
		flushSync();
	};
}
