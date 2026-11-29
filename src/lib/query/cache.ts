// The one cache of what the app reads from the chain, the subgraph and the
// APIs, on @tanstack/query-core: it keeps each value under its key and shares
// a read in progress among everything that asks for that key. It reads
// nothing on its own; a query (web3Query.svelte.ts) decides when.

import { QueryClient, type QueryKey } from '@tanstack/query-core';
import { invalidationCount } from './invalidation.js';

/** A key may hold strings, numbers, bigints, and arrays and objects of them */
export function hashKey(key: QueryKey): string {
	return JSON.stringify(key, (_name, value) => (typeof value === 'bigint' ? `${value}n` : value));
}

/**
 * Nothing in it is read but when a query asks: a failed read is not retried
 * by query-core, nor paused offline (a failed read is what raises the
 * RPC-down banner), and a value is never collected.
 */
export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			queryKeyHashFn: hashKey,
			retry: false,
			networkMode: 'always',
			gcTime: Infinity,
			staleTime: Infinity,
			enabled: false,
			refetchOnWindowFocus: false,
			refetchOnReconnect: false
		}
	}
});

/**
 * A read that callers share while it is in progress: once it has landed, the
 * next caller reads again. A caller after a transaction landed starts
 * another, under a key of its own, and leaves the read begun before it to
 * the callers it has.
 */
export function readShared<T>(queryKey: QueryKey, read: () => Promise<T>): Promise<T> {
	return queryClient.fetchQuery({
		queryKey: [...queryKey, invalidationCount()],
		queryFn: read,
		staleTime: 0,
		// Kept only while in progress: nothing reads it from the cache
		gcTime: 0
	});
}
