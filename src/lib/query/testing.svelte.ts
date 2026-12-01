// What a test needs of the layer, whether it tests the layer or an app made
// on it: to show a value as a page does, to hold one as if it had been read,
// to empty what was read, and to say that a block passed. No part of an app:
// the index does not export it, and a test imports this file.

import { flushSync } from 'svelte';
import { allEntries, entryFor, readerKey } from './cache.svelte.js';
import { chainMoved } from './calls.js';
import { invalidationCount } from './invalidation.js';

/**
 * Reads `read` in an effect, as a page that shows it would, until the stop
 * it returns: a Web3Value reads itself while something shows it, and a test
 * shows it the same way
 */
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

/**
 * Empties every value there is, as if none had been read, and what the chain
 * answered each call with. The cache lives for the life of the page, and a
 * test file is one page: what one test read is emptied before the next reads
 */
export function emptyCache(): void {
	for (const entry of allEntries()) entry.reset();
	chainMoved();
}

/**
 * Holds `value` as what `read` last read for `args` (its own arguments: not
 * the context a `readWith` reader takes first), as if it had just been read:
 * a test of what shows a value made from that reader puts it there, where
 * the read would, and the value is fresh, so showing it reads nothing
 */
export function holdRead<T>(
	read: (...args: never[]) => Promise<T>,
	args: readonly unknown[],
	value: NoInfer<T>
): void {
	const entry = entryFor<T>([readerKey(read), args]);
	entry.value = value;
	entry.updatedAt = Date.now();
	entry.failure = null;
	entry.asOf = invalidationCount();
}

/** Empties what `read` last read for `args`, as a value nobody has read: a store is imported once, and has no clear */
export function emptyRead(
	read: (...args: never[]) => Promise<unknown>,
	args: readonly unknown[]
): void {
	entryFor([readerKey(read), args]).reset();
}

/**
 * A block passes: a test that changes what its chain answers, and asks again,
 * says so, since a call made again within the block is answered by what it
 * read. Loaded as it is called, so it reaches the modules a test loaded after
 * it reset them.
 */
export async function aBlockLater(): Promise<void> {
	(await import('./calls.js')).chainMoved();
}
