import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * `src/lib/protocol/` is the protocol's rules and maths as pure functions:
 * what a page may call while it renders, and what a reader, a store or a flow
 * decides with. It reads nothing and keeps nothing, so the only package it may
 * import is viem, for its address helpers; the layer table keeps it off every
 * directory that reads (layers.test.ts).
 */

const PROTOCOL = 'src/lib/protocol';
const PACKAGES = new Set(['viem']);

describe('lib/protocol', () => {
	it('imports no package but viem', () => {
		const violations = sources(PROTOCOL).flatMap((file) =>
			specifiers(readFileSync(file, 'utf8'))
				.filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('#lib/'))
				.filter((specifier) => !PACKAGES.has(specifier))
				.map((specifier) => `${file} imports ${specifier}`)
		);

		expect(violations).toEqual([]);
	});

	it('holds no reactive state and makes no request', () => {
		const violations = sources(PROTOCOL).flatMap((file) => {
			const code = readFileSync(file, 'utf8');
			return [
				...(/\.svelte(\.ts)?$/.test(file) ? [`${file} is a Svelte module`] : []),
				...(/\bfetch\(/.test(code) ? [`${file} calls fetch`] : [])
			];
		});

		expect(violations).toEqual([]);
	});
});
