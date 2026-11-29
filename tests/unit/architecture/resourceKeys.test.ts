import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources';

/**
 * Two Web3Resources with one key are one value: they share its read, so they
 * must read it the same way, or what is shown depends on which read first
 * (the delegate modal once read a pasted address with its checksum's
 * capitals, the rate page the same delegate lowercased). So a key that two
 * resources share comes from one function (`delegateFigures`), and each name
 * a resource key starts with is written in one file.
 *
 * The stores, the readers and the layer itself are left out: a store's key
 * is a Web3Query's, in a namespace of its own (a resource's keys are under
 * `['resource', ...]`). Not seen: a key whose name is not a literal in one of
 * the forms below.
 */
const NOT_RESOURCES = ['src/lib/stores/', 'src/lib/internals/', 'src/lib/query/'];

/** The names the resource keys in `source` start with: `key: ['name'`, `walletQuery('name'`, `forAccount('name'` */
export function resourceKeyNames(source: string): string[] {
	const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
	const forms = [
		/\bkey:\s*\[\s*['"]([^'"]+)['"]/g,
		/\bwalletQuery(?:<[^>]*>)?\(\s*['"]([^'"]+)['"]/g,
		/\bforAccount(?:<[^>]*>)?\(\s*['"]([^'"]+)['"]/g
	];
	return forms.flatMap((form) => [...code.matchAll(form)].map((match) => match[1]!));
}

describe('resourceKeyNames (the scan itself)', () => {
	it('finds the name in each form, split over lines or with type arguments', () => {
		const source = [
			"source: () => ({ key: ['fee', amount], read }),",
			'return { key: [\n\t"quote", name, inputs], read };',
			"walletQuery<bigint>('boldBalance', 'load BOLD balance', readBold);",
			"walletQuery(\n\t'lqtyBalance',\n\t'load LQTY balance',",
			"source: () => forAccount('earnPositions', readEarnPositions)"
		].join('\n');
		expect(resourceKeyNames(source)).toEqual([
			'fee',
			'quote',
			'boldBalance',
			'lqtyBalance',
			'earnPositions'
		]);
	});

	it('leaves out comments and a key whose name is not a literal', () => {
		const source = [
			"// key: ['commented', id]",
			"/* walletQuery('alsoCommented', */",
			'source: () => ({ key: [name, id], read })'
		].join('\n');
		expect(resourceKeyNames(source)).toEqual([]);
	});
});

describe('resource keys', () => {
	it('each name is written in one file: a key two resources share comes from one function', () => {
		const filesOf = new Map<string, Set<string>>();
		for (const file of sources('src')) {
			if (NOT_RESOURCES.some((dir) => file.startsWith(dir))) continue;
			for (const name of resourceKeyNames(readFileSync(file, 'utf8'))) {
				filesOf.set(name, (filesOf.get(name) ?? new Set()).add(file));
			}
		}
		const shared = [...filesOf]
			.filter(([, files]) => files.size > 1)
			.map(([name, files]) => `${name}: ${[...files].sort().join(', ')}`);

		expect(filesOf.size).toBeGreaterThan(20);
		expect(shared).toEqual([]);
	});
});
