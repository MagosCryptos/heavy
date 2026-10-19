import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources.js';

/**
 * A type that no other file names is not part of anything's interface:
 * `export` on it only makes the list of types look longer than it is (58
 * of 180 were like that). Export a type when a second file uses it.
 */

/** The names a source exports as a type or an interface */
export function exportedTypes(source: string): string[] {
	return [...source.matchAll(/^export (?:type|interface) ([A-Z]\w*)/gm)].map((match) => match[1]!);
}

describe('exportedTypes (the scan itself)', () => {
	it('finds exported types and interfaces, not local ones or re-exports', () => {
		const source = [
			'export type A = string;',
			'export interface B<T> {}',
			'type C = number;',
			"export type { D } from './d.js';",
			'  export type E = 1;'
		].join('\n');
		expect(exportedTypes(source)).toEqual(['A', 'B']);
	});
});

describe('exported types', () => {
	it('are used by a file other than their own', () => {
		const files = [...sources('src'), ...sources('tests')].map((path) => ({
			path,
			text: readFileSync(path, 'utf8')
		}));
		const unused: string[] = [];
		for (const { path, text } of files) {
			if (!path.startsWith('src/lib')) continue;
			for (const name of exportedTypes(text)) {
				const word = new RegExp(`\\b${name}\\b`);
				if (!files.some((other) => other.path !== path && word.test(other.text))) {
					unused.push(`${path}: ${name}`);
				}
			}
		}
		expect(unused).toEqual([]);
	});
});
