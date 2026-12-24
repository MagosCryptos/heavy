// What a test needs of the layer, whether it tests the layer or an app made
// on it: to show a value as a page does, to hold one as if it had been read,
// to empty what was read, and to say that a block passed. No part of an app:
// the index does not export it, and a test imports this file. With the index
// it is all a test of an app takes from the layer (`web3stateEntry.test.ts`).

import { flushSync } from 'svelte';
import { entries, entryFor, valueKey } from './cache.svelte.js';
import { forgetBeats } from './blockClock.js';
import { forgetAnswers } from './calls.js';
import { changeCount } from './invalidation.js';
import { chainId, forgetPosition } from './position.js';
import { forgetNonces } from './nonces.js';
import { writeOn, type Write } from './write.js';

/**
 * The write a transaction hands its `send`, for a test that calls a step's
 * `send` itself, with no transaction around it: on the chain the app reads as
 * it is called
 */
export const write: Write = (call, options) => writeOn(chainId())(call, options);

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
 * Empties every value there is, as if none had been read, what the chain
 * answered each call with, the block it was last read at, and what was seen of
 * an account's waiting transactions. What the cache
 * holds lasts the page, and a test file is one page: what one test read is
 * emptied before the next reads, and its chain starts at whatever head it says
 */
export function emptyCache(): void {
	for (const entry of entries.values()) entry.deref()?.reset();
	forgetAnswers();
	forgetPosition();
	forgetBeats();
	forgetNonces();
}

/**
 * Holds `value` as what `read` last read for `args` (its own arguments: not
 * the context a `readWith` reader takes first) on the chain the app reads, as
 * if it had just been read:
 * a test of what shows a value made from that reader puts it there, where
 * the read would, and the value is fresh, so showing it reads nothing
 */
export function holdRead<T>(
	read: (...args: never[]) => Promise<T>,
	args: readonly unknown[],
	value: NoInfer<T>
): void {
	entryFor<T>(valueKey(chainId(), read, args)).put(value, changeCount());
}

/** Empties what `read` last read for `args`, as a value nobody has read: a state object is imported once, and has no clear */
export function emptyRead(
	read: (...args: never[]) => Promise<unknown>,
	args: readonly unknown[]
): void {
	entryFor(valueKey(chainId(), read, args)).reset();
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

// What the layer keeps to itself and a test of an app still asks it, each by
// the name it has inside:
// - `settings`: what the layer was told (`configure`), for a test of what an
//   app tells it, and for one that goes by a timing it was told
// - `onInvalidate` and `onDrop`: a registration of the test's own, as a value
//   makes one for itself, to see what a flow has read again or dropped
// - `noteMinedBlock`: a transaction mined in a block, as a `Web3Transaction`
//   notes it, for a test of what a request to a source names after it
// - `floorOf`: the newest block the layer learnt of a chain
// - `reconcileSent`: what the layer decides for a transaction sent in an
//   earlier run, for a test of an app's own `Deferral`
export { config as settings } from './config.js';
export { onDrop, onInvalidate } from './invalidation.js';
export { noteMinedBlock, reconcileSent } from './mining.js';
export { floorOf } from './position.js';
