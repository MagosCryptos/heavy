import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * `src/lib/internals/protocol/` holds two kinds of file. `rules.ts` is the
 * protocol's rules and maths as pure functions: what a page may call while it
 * renders, and what a reader, a store or a flow decides with. It reads
 * nothing and keeps nothing, so the only package it may import is viem, for
 * its address helpers, and the only part of src/lib it may import is `types`
 * and `utils` (the layer table lets the whole directory reach `internals/web3`,
 * for the three files that state the deployment's facts).
 */

const PROTOCOL = 'src/lib/internals/protocol';
const PACKAGES = new Set(['viem']);

/** The deployment's facts, which read the build's configuration: not rules */
const FACTS = new Set(['deployment.ts', 'environment.ts', 'explorer.ts']);

const rules = sources(PROTOCOL).filter((file) => !FACTS.has(file.slice(PROTOCOL.length + 1)));

describe('lib/internals/protocol rules', () => {
	it('import no package but viem', () => {
		const violations = rules.flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('#lib/'))
				.filter((specifier) => !PACKAGES.has(specifier))
				.map((specifier) => `${file} imports ${specifier}`)
		);

		expect(violations).toEqual([]);
	});

	it('import only types, utils and each other', () => {
		const violations = rules.flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) =>
					specifier.startsWith('#lib/')
						? !/^#lib\/(types|utils)\//.test(specifier)
						: specifier.startsWith('.') &&
							!specifier.startsWith('./') &&
							!specifier.startsWith('../../../config/')
				)
				.map((specifier) => `${file} imports ${specifier}`)
		);

		expect(violations).toEqual([]);
	});

	it('hold no reactive state and make no request', () => {
		const violations = rules.flatMap((file) => {
			const code = readFileSync(file, 'utf8');
			return [
				...(/\.svelte(\.ts)?$/.test(file) ? [`${file} is a Svelte module`] : []),
				...(/\bfetch\(/.test(code) ? [`${file} calls fetch`] : [])
			];
		});

		expect(violations).toEqual([]);
	});
});
