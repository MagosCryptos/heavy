import { describe, it, expect } from 'vitest';
import { shareEqual } from '#lib/web3state/share.js';

describe('shareEqual', () => {
	it('hands back the value held when all of the new one equals it', () => {
		const held = { rows: [{ id: 1n, tags: ['a'] }], total: 2n };

		expect(shareEqual(held, { rows: [{ id: 1n, tags: ['a'] }], total: 2n })).toBe(held);
	});

	it('keeps the parts that are equal and takes the ones that changed', () => {
		const held = { rows: [{ id: 1n }, { id: 2n }], total: 2n };

		const shared = shareEqual(held, { rows: [{ id: 1n }, { id: 3n }], total: 2n });

		expect(shared).toEqual({ rows: [{ id: 1n }, { id: 3n }], total: 2n });
		expect(shared).not.toBe(held);
		expect(shared.rows).not.toBe(held.rows);
		expect(shared.rows[0]).toBe(held.rows[0]);
		expect(shared.rows[1]).not.toBe(held.rows[1]);
	});

	it.each<[string, unknown, unknown]>([
		['a list that grew', [1, 2], [1, 2, 3]],
		['a list that shrank', [1, 2, 3], [1, 2]],
		['an object that gained a property', { a: 1 }, { a: 1, b: 2 }],
		['an object that lost one', { a: 1, b: 2 }, { a: 1 }],
		['an object whose property moved to another name', { a: 1 }, { b: 1 }],
		['a list from an object with its indices', { 0: 'a' }, ['a']],
		['a bigint from the number', { a: 1n }, { a: 1 }],
		['null from an empty object', { a: null }, { a: {} }]
	])('tells %s', (_name, held, next) => {
		const shared = shareEqual(held, next);

		expect(shared).not.toBe(held);
		expect(shared).toStrictEqual(next);
	});

	it('takes a Date or a class as the same only when it is the same object', () => {
		const at = new Date(5);
		const held = { at, when: new Date(7) };

		const shared = shareEqual(held, { at, when: new Date(7) });

		expect(shared).not.toBe(held);
		expect(shared.at).toBe(at);
	});

	// A value that can't be gone through is still a value: read a second time,
	// a tree whose leaves name their parent once left its read unfinished for good
	it.each<[string, () => object]>([
		[
			'holds itself',
			() => {
				const tree = { name: 'root', leaves: [] as object[] };
				tree.leaves.push({ name: 'leaf', parent: tree });
				return tree;
			}
		],
		[
			'throws as it is looked at',
			() => ({
				get name(): string {
					throw new Error('gone');
				}
			})
		]
	])('hands back one that %s as it came', (_name, make) => {
		const next = make();

		expect(shareEqual(make(), next)).toBe(next);
	});

	it('keeps a list a list', () => {
		const shared = shareEqual([{ id: 1 }, { id: 2 }], [{ id: 1 }, { id: 9 }]);

		expect(Array.isArray(shared)).toBe(true);
		expect(shared).toHaveLength(2);
	});
});
