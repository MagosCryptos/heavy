import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources.js';

/**
 * A type that no other file names is not part of anything's interface:
 * `export` on it only makes the list of types look longer than it is (58
 * of 180 were like that). Export a type when a second file uses it. And a
 * type that is named only once is a shape with a name for no one to use: 39
 * of them were, and each is written where it is used instead.
 */

/** The names a source declares as a type or an interface, and whether each is exported */
export function declaredTypes(source: string): { name: string; exported: boolean }[] {
	return [...source.matchAll(/^(export )?(?:type|interface) ([A-Z]\w*)/gm)].map((match) => ({
		name: match[2]!,
		exported: match[1] !== undefined
	}));
}

describe('declaredTypes (the scan itself)', () => {
	it('finds types and interfaces at the start of a line, and whether they are exported', () => {
		const source = [
			'export type A = string;',
			'export interface B<T> {}',
			'type C = number;',
			"export type { D } from './d.js';",
			'  export type E = 1;'
		].join('\n');
		expect(declaredTypes(source)).toEqual([
			{ name: 'A', exported: true },
			{ name: 'B', exported: true },
			{ name: 'C', exported: false }
		]);
	});
});

const files = [...sources('src'), ...sources('tests')].map((path) => ({
	path,
	text: readFileSync(path, 'utf8')
}));

/** The files (and how often each) that name `type`, as a whole word */
function mentions(type: string) {
	const word = new RegExp(`\\b${type}\\b`, 'g');
	return files.flatMap(({ path, text }) => {
		const count = text.match(word)?.length ?? 0;
		return count > 0 ? [{ path, count }] : [];
	});
}

describe('type declarations in src/lib', () => {
	// A component's own `interface Props` is named once, by $props()
	const declared = files
		.filter(({ path }) => path.startsWith('src/lib'))
		.flatMap(({ path, text }) => declaredTypes(text).map((type) => ({ path, ...type })));

	it('are exported only when a file other than their own uses them', () => {
		const unused = declared
			.filter(({ exported }) => exported)
			.filter(({ name, path }) => mentions(name).every((m) => m.path === path))
			.map(({ path, name }) => `${path}: ${name}`);
		expect(unused).toEqual([]);
	});

	it('are named more than once', () => {
		const once = declared
			.filter(({ path }) => path.endsWith('.ts'))
			.filter(({ name }) => mentions(name).reduce((sum, m) => sum + m.count, 0) <= 2)
			.map(({ path, name }) => `${path}: ${name}`);
		expect(once).toEqual([]);
	});
});
