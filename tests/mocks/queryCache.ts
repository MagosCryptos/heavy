// The query layer's cache lives for the life of the page, and a test file is
// one page: what one test read is emptied before the next reads it.

import { allEntries, entryFor, type QueryKey } from '#lib/query/cache.svelte.js';
import { invalidationCount } from '#lib/query/invalidation.js';

/** Empties every key there is, as if none had been read */
export function emptyCache(): void {
	for (const entry of allEntries()) entry.reset();
}

/** Empties one key, as a store nobody has read for: a store is imported once, and has no clear */
export function emptyKey(key: QueryKey): void {
	entryFor(key).reset();
}

/**
 * Holds `value` under `key` as if it had just been read: a test of what
 * shows a store's value puts it there, where the store's read would, and the
 * value is fresh, so showing it reads nothing
 */
export function holdValue<T>(key: QueryKey, value: T): void {
	const entry = entryFor<T>(key);
	entry.value = value;
	entry.updatedAt = Date.now();
	entry.failure = null;
	entry.asOf = invalidationCount();
}
