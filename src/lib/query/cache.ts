// The one cache of what the app reads from the chain, the subgraph and the
// APIs, on @tanstack/query-core: it keeps each value under its key and shares
// a read in progress among everything that asks for that key. It reads
// nothing on its own; a query (web3Query.svelte.ts) decides when.

import { QueryClient, type QueryKey } from '@tanstack/query-core';

// Each value as text no value of another type or shape has: a string is
// quoted and a bigint isn't (`5n`, never `"5n"`), NaN and the infinities and
// an undefined in a list are their own tokens (JSON made each null), and a
// plain object's properties are in order of name, so the order they were
// written in doesn't matter, and one that is undefined counts as absent.
function encode(value: unknown): string {
	switch (typeof value) {
		case 'string':
			return JSON.stringify(value);
		case 'number':
			// -0 as 0; NaN, Infinity and -Infinity as they are written
			return Object.is(value, -0) ? '0' : String(value);
		case 'bigint':
			return `${value}n`;
		case 'boolean':
			return String(value);
		case 'undefined':
			return 'undefined';
		case 'object': {
			if (value === null) return 'null';
			if (Array.isArray(value)) return `[${value.map(encode).join(',')}]`;
			const prototype = Object.getPrototypeOf(value);
			if (prototype === Object.prototype || prototype === null) {
				const entries = Object.entries(value)
					.filter(([, field]) => field !== undefined)
					.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
				return `{${entries.map(([name, field]) => `${JSON.stringify(name)}:${encode(field)}`).join(',')}}`;
			}
			// A Date, a Map, a Set, a class: as JSON, every Map was {}
			throw new TypeError(`A query key can't hold a ${prototype?.constructor?.name ?? 'object'}`);
		}
		default:
			throw new TypeError(`A query key can't hold a ${typeof value}`);
	}
}

/**
 * The key as text, which is its value's identity in the cache: two keys hash
 * the same only when they hold the same strings, numbers, bigints, booleans,
 * nulls, and lists and plain objects of them. Anything else throws, as a key
 * that would share its value with another's.
 */
export function hashKey(key: QueryKey): string {
	return encode(key);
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
