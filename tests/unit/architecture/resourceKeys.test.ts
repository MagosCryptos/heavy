import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources';

/**
 * Two values with one key are one value: they share its read, so they must
 * read it the same way, or what is shown depends on which read first (the
 * delegate modal once read a pasted address with its checksum's capitals, the
 * rate page the same delegate lowercased). So a key that two of them share
 * comes from one function (`delegateFigures`, `earnPositionsOf`), and each
 * name a key starts with is written in one file: a store's, a model's and a
 * component's keys are in one cache, with no namespace apart.
 *
 * The layer itself is left out. Not seen: a key whose name is not a literal
 * in one of the forms below.
 */
const NOT_SCANNED = ['src/lib/query/'];

/**
 * A name two files still write: the store keeps the connected account's
 * (a Web3Query's key, `[name, { arg }]`) and the account page reads the same
 * for the account it shows (`[name, account]`). Two keys, so one thing is read
 * twice, and neither can take the other's value. It goes when the store names
 * its key from the function the page uses, as the deposits' store does.
 */
const READ_TWICE = ['sboldPosition'];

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

describe('keys', () => {
	it('each name is written in one file: a key two values share comes from one function', () => {
		const filesOf = new Map<string, Set<string>>();
		for (const file of sources('src')) {
			if (NOT_SCANNED.some((dir) => file.startsWith(dir))) continue;
			for (const name of resourceKeyNames(readFileSync(file, 'utf8'))) {
				filesOf.set(name, (filesOf.get(name) ?? new Set()).add(file));
			}
		}
		const shared = [...filesOf]
			.filter(([name, files]) => files.size > 1 && !READ_TWICE.includes(name))
			.map(([name, files]) => `${name}: ${[...files].sort().join(', ')}`);

		expect(filesOf.size).toBeGreaterThan(40);
		expect(shared).toEqual([]);
		// An excuse that no longer excuses anything is taken out
		expect(READ_TWICE.filter((name) => (filesOf.get(name)?.size ?? 0) < 2)).toEqual([]);
	});
});
