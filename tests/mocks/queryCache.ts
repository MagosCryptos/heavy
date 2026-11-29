// The query layer's cache lives for the life of the page, and a test file is
// one page: what one test read is emptied before the next reads it.

import { allEntries, entryFor, type QueryKey } from '#lib/query/cache.svelte.js';

/** Empties every key there is, as if none had been read */
export function emptyCache(): void {
	for (const entry of allEntries()) entry.reset();
}

/** Empties the keys that begin with `first`: `'resource'` for every Web3Resource's */
export function emptyKeysUnder(first: string): void {
	for (const entry of allEntries()) if (entry.key[0] === first) entry.reset();
}

/** Empties one key, as a store nobody has read for: a store is imported once, and has no clear */
export function emptyKey(key: QueryKey): void {
	entryFor(key).reset();
}
