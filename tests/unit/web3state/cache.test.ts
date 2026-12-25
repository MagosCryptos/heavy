import { describe, it, expect, afterEach } from 'vitest';
import { hashKey } from '#lib/web3state/cache.svelte.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import { Web3Value } from '#lib/web3state/index.js';

// The hash is the value's identity in the cache: two keys that hash the same
// share one value, whatever each reader meant by its own
describe('hashKey', () => {
	afterEach(() => emptyCache());

	// Each pair hashed the same through JSON.stringify
	it.each<[string, unknown[], unknown[]]>([
		['a bigint from the string of it', ['x', 5n], ['x', '5n']],
		['a bigint from the number', ['x', 5n], ['x', 5]],
		['undefined from null, in a list', ['x', undefined], ['x', null]],
		['NaN from null', ['x', NaN], ['x', null]],
		['Infinity from null', ['x', Infinity], ['x', null]],
		['-Infinity from Infinity', ['x', -Infinity], ['x', Infinity]],
		['a number from the string of it', ['x', 1], ['x', '1']],
		['true from the string of it', ['x', true], ['x', 'true']],
		['null from the string of it', ['x', null], ['x', 'null']],
		['a nested list from a flat one', [['a', 'b']], ['a', 'b']],
		['a property that is null from one that is absent', [{ a: null }], [{}]]
	])('tells %s', (_name, a, b) => {
		expect(hashKey(a)).not.toBe(hashKey(b));
	});

	it.each<[string, unknown[], unknown[]]>([
		[
			'an object in any order of its properties',
			[{ a: 1, b: { c: 2n, d: 3 } }],
			[{ b: { d: 3, c: 2n }, a: 1 }]
		],
		[
			'an object with a property that is undefined as one without it',
			[{ a: 1, b: undefined }],
			[{ a: 1 }]
		],
		['-0 as 0', ['x', -0], ['x', 0]]
	])('hashes %s the same', (_name, a, b) => {
		expect(hashKey(a)).toBe(hashKey(b));
	});

	// They have no meaning as a key: as JSON, every Map was {} and a function null
	it.each<[string, unknown]>([
		['a Date', new Date(0)],
		['a Map', new Map([[1, 2]])],
		['a Set', new Set([1])],
		['a function', () => 1],
		['a symbol', Symbol('a')],
		[
			'an instance of a class',
			new (class Point {
				x = 1;
			})()
		]
	])('refuses %s', (_name, value) => {
		expect(() => hashKey(['x', value])).toThrow(TypeError);
		expect(() => hashKey(['x', { nested: [value] }])).toThrow(TypeError);
	});

	// Whoever wrote the key is told which of its parts was refused
	it.each<[string, unknown]>([
		['Map', new Map()],
		['Point', new (class Point {})()],
		['function', () => 1],
		['symbol', Symbol('a')]
	])('says it was a %s it refused', (name, value) => {
		expect(() => hashKey(['x', [value]])).toThrow(new RegExp(`can't hold a ${name}\\b`));
	});

	it('keeps the values of two keys that differ only in type apart', async () => {
		const read = (five: bigint | string) => Promise.resolve(typeof five);
		const asBigint = new Web3Value({ label: 'read test value', read, of: () => [5n] });
		const asString = new Web3Value({ label: 'read test value', read, of: () => ['5n'] });

		await asBigint.freshValue();
		await asString.freshValue();

		expect(asBigint.current).toBe('bigint');
		expect(asString.current).toBe('string');
	});
});
