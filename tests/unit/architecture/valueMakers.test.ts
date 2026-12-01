import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources } from './sources';

// A function whose whole body returns a new Web3Value hands its caller a value
// that reads itself, not the figure: a caller that took it for the figure
// would show `[object Object]`, or call it in a `$derived` and make a value on
// every run. So it says what it returns twice, where a call and where the
// file is read: its name starts with `valueOf`, and its return type is
// declared, not left to be inferred
const MAKER = /\{\s*return new Web3Value\b/g;

/** The signatures of the functions in `source` that only return a new Web3Value, from `function` to the body */
function makerSignatures(source: string): string[] {
	return [...source.matchAll(MAKER)].map((match) =>
		source.slice(source.lastIndexOf('function ', match.index), match.index).trim()
	);
}

/** The name a signature declares */
function nameOf(signature: string): string {
	return signature.slice('function '.length).split(/[(<]/)[0]!;
}

const files = sources('src').map((file) => ({ file, source: readFileSync(file, 'utf8') }));
const makers = files.flatMap(({ file, source }) =>
	makerSignatures(source).map((signature) => ({ file, signature, name: nameOf(signature) }))
);

describe('a function that makes a Web3Value', () => {
	it('is found by this scan', () => {
		expect(makers.length).toBeGreaterThan(0);
	});

	it('is named valueOf…', () => {
		const misnamed = makers
			.filter(({ name }) => !/^valueOf[A-Z]/.test(name))
			.map(({ file, name }) => `${file}: ${name}`);

		expect(misnamed).toEqual([]);
	});

	it('declares that it returns one, and of what', () => {
		const undeclared = makers
			.filter(({ signature }) => !/\): Web3Value<[\s\S]+>$/.test(signature))
			.map(({ file, name }) => `${file}: ${name}`);

		expect(undeclared).toEqual([]);
	});

	it('is the only function named valueOf…', () => {
		const made = new Set(makers.map(({ name }) => name));
		const others = files.flatMap(({ file, source }) =>
			[...source.matchAll(/\bfunction (valueOf[A-Z]\w*)/g)]
				.map((match) => match[1]!)
				.filter((name) => !made.has(name))
				.map((name) => `${file}: ${name}`)
		);

		expect(others).toEqual([]);
	});
});
