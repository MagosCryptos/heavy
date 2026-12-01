import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, normalize } from 'path';
import { sources, specifiers } from '../architecture/sources';

// src/lib/state is sorted by what a file is about, as src/lib/internals and
// src/lib/components are: a topic's state object sits beside the forms, the
// page's own values and the rules of that topic. What tells a state object
// from the rest is the barrel, which exports the state objects and nothing
// else: a state object is made once, where its file is loaded, and everything
// else is made by the component that uses it, or holds nothing
const STATE = 'src/lib/state';
const TOPICS = [
	'account',
	'deployment',
	'earn',
	'governance',
	'legacy',
	'loans',
	'protocol',
	'redeem',
	'sources',
	'transactions'
];

/** The files the barrel exports from */
const inBarrel = new Set(
	specifiers(readFileSync(join(STATE, 'index.ts'), 'utf8'))
		.filter((specifier) => specifier.startsWith('.'))
		.map((specifier) => normalize(join(STATE, specifier)).replace(/\.js$/, '.ts'))
);

/** Whether a file makes an object as it is loaded and exports it */
function makesAnObjectOnce(file: string): boolean {
	return /^export const \w+ = new \w+/m.test(readFileSync(file, 'utf8'));
}

const files = sources(STATE).filter((file) => file !== join(STATE, 'index.ts'));

describe('how src/lib/state is laid out', () => {
	it('is a directory per topic: only the barrel and its notes sit beside them', () => {
		expect(readdirSync(STATE).sort()).toEqual([...TOPICS, 'CLAUDE.md', 'index.ts'].sort());
	});

	it('keeps a topic flat', () => {
		const nested = TOPICS.flatMap((topic) =>
			readdirSync(join(STATE, topic))
				.filter((name) => statSync(join(STATE, topic, name)).isDirectory())
				.map((name) => join(topic, name))
		);

		expect(nested).toEqual([]);
	});

	it('has the barrel export from every file that makes an object once', () => {
		expect(files.filter((file) => makesAnObjectOnce(file) && !inBarrel.has(file))).toEqual([]);
	});

	it('has the barrel export from no other file', () => {
		expect([...inBarrel].filter((file) => !makesAnObjectOnce(file))).toEqual([]);
	});

	// A state object is made outside any component, so a $derived it keeps is
	// owned by no effect, and a Web3Value refuses to be read in one: the page
	// that first reads it fails. What a state object works out from its values
	// is a Web3Derived, which shows them, and anything else a getter
	it("keeps no $derived in a state object's file", () => {
		const code = (file: string) =>
			readFileSync(file, 'utf8')
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.replace(/^\s*\/\/.*$/gm, '');

		expect([...inBarrel].filter((file) => /\$derived\b/.test(code(file)))).toEqual([]);
	});
});
