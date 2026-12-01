import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources';

/**
 * Two values with one key are one value: they share its read, so they must
 * read it the same way, or what is shown depends on which read first (the
 * delegate modal once read a pasted address with its checksum's capitals, the
 * rate page the same delegate lowercased). A value made from a reader names
 * no key, and cannot go wrong so. For the ones that still name one, each name
 * a key starts with is written in one file: a store's, a model's and a
 * component's keys are in one cache, with no namespace apart.
 *
 * The layer itself is left out. Not seen: a key whose name is not a literal
 * in one of the forms below.
 */
const NOT_SCANNED = ['src/lib/query/'];

/** The names the keys in `source` start with: `key: ['name'` */
export function keyNames(source: string): string[] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/\bkey:\s*\[\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!);
}

describe('keyNames (the scan itself)', () => {
	it('finds the name, on one line or split over two', () => {
		const source = [
			"source: () => ({ key: ['fee', amount], read }),",
			'return { key: [\n\t"quote", name, inputs], read };'
		].join('\n');
		expect(keyNames(source)).toEqual(['fee', 'quote']);
	});

	it('leaves out comments and a key whose name is not a literal', () => {
		const source = [
			"// key: ['commented', id]",
			"/* key: ['alsoCommented'] */",
			'source: () => ({ key: [name, id], read })'
		].join('\n');
		expect(keyNames(source)).toEqual([]);
	});
});

describe('keys', () => {
	it('each name is written in one file: a key two values share comes from one function', () => {
		const filesOf = new Map<string, Set<string>>();
		for (const file of sources('src')) {
			if (NOT_SCANNED.some((dir) => file.startsWith(dir))) continue;
			for (const name of keyNames(readFileSync(file, 'utf8'))) {
				filesOf.set(name, (filesOf.get(name) ?? new Set()).add(file));
			}
		}
		const shared = [...filesOf]
			.filter(([, files]) => files.size > 1)
			.map(([name, files]) => `${name}: ${[...files].sort().join(', ')}`);

		// Fewer with each value made from a reader, which names none (the guard goes with the last)
		expect(filesOf.size).toBeGreaterThan(0);
		expect(shared).toEqual([]);
	});
});
