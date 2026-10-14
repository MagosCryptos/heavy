import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * A <button> with no type is a submit button, so inside a form a click on
 * it submits the form. The collateral picker, the tabs and a modal's close
 * button sat in the borrow, multiply, Update Loan and rate forms without a
 * type, and a click on any of them started a flow for the position as typed
 * so far. Every raw <button> says what it is. (ui/Button.svelte defaults to
 * 'button' and passes {type} on.)
 */

/** The opening tags of <button> elements in a Svelte file that have no type */
export function untypedButtons(source: string): number[] {
	const found: number[] = [];
	const open = /<button(?=[\s>/])/g;
	for (let match = open.exec(source); match; match = open.exec(source)) {
		let i = match.index + '<button'.length;
		let depth = 0;
		let quote = '';
		let topLevel = '';
		let braces = '';
		for (; i < source.length; i++) {
			const ch = source[i];
			if (depth > 0) {
				// Inside {…}: an arrow's '>' or a string with a brace is not the tag's end
				if (quote) {
					if (ch === quote && source[i - 1] !== '\\') quote = '';
				} else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
				else if (ch === '{') depth++;
				else if (ch === '}' && --depth === 0) continue;
				braces += ch;
				continue;
			}
			if (ch === '{') {
				depth = 1;
				braces += ' | ';
			} else if (ch === '>') break;
			else topLevel += ch;
		}
		const typed =
			/(^|\s)type\s*=/.test(topLevel) ||
			/(^| \| )\s*type\s*(?= \| |$)/.test(braces) ||
			/(^| \| )\s*\.\.\./.test(braces);
		if (!typed) found.push(source.slice(0, match.index).split('\n').length);
	}
	return found;
}

function svelteFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return svelteFiles(path);
		return name.endsWith('.svelte') ? [path] : [];
	});
}

describe('untypedButtons (the scan itself)', () => {
	it('finds a button with no type, including one with an arrow function in a handler', () => {
		expect(untypedButtons('<button class="a" onclick={() => go()}>x</button>')).toEqual([1]);
		expect(untypedButtons('\n<button\n\tclass="a"\n\tonclick={() => go()}\n>')).toEqual([2]);
	});

	it('accepts type="button", type="submit", {type} and a spread', () => {
		expect(untypedButtons('<button type="button">x</button>')).toEqual([]);
		expect(untypedButtons('<button class="a" type="submit">x</button>')).toEqual([]);
		expect(untypedButtons('<button class="a" {type} {disabled}>x</button>')).toEqual([]);
		expect(untypedButtons('<button {...rest}>x</button>')).toEqual([]);
		expect(untypedButtons('<button onclick={() => a > b} type="button">x</button>')).toEqual([]);
	});

	it('is not fooled by a type inside a handler or by other tags', () => {
		expect(untypedButtons('<button onclick={() => (type = "x")}>x</button>')).toEqual([1]);
		expect(untypedButtons('<buttons></buttons><div type="button"></div>')).toEqual([]);
	});
});

describe('buttons', () => {
	it('all say whether they submit', () => {
		const found: string[] = [];
		for (const file of svelteFiles('src')) {
			for (const line of untypedButtons(readFileSync(file, 'utf8'))) {
				found.push(`${file}:${line}`);
			}
		}
		expect(found).toEqual([]);
	});
});
