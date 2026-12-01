// A model reads its values while its page shows them, so a test makes it as
// a component does and shows what the page shows. A value on its own is
// shown with `show` (`#lib/web3state/testing.svelte.js`).

import { flushSync } from 'svelte';
import { onTestFinished } from 'vitest';

const modelsShown: (() => void)[] = [];

/**
 * A model, made as a component makes it (in an effect root, so its $deriveds
 * and effects have an owner) and shown as its page shows it: `shows` reads
 * what the page's markup reads, which is what has its values read. Ended
 * when the test is, or by `leaveModels()` before that.
 */
export function showModel<T>(make: () => T, shows?: (model: T) => unknown): T {
	let model!: T;
	modelsShown.push(
		$effect.root(() => {
			model = make();
			if (shows) $effect(() => void shows(model));
		})
	);
	flushSync();
	onTestFinished(leaveModels);
	return model;
}

/** The page is left: every model shown so far ends, as its component would with the page */
export function leaveModels(): void {
	for (const stop of modelsShown.splice(0)) stop();
	flushSync();
}
