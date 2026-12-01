import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * `src/lib/internals/recipes/` is what sends: a write, an approval, a permit,
 * the steps of a recipe. `src/lib/state/transactions/` is all of it the rest
 * of the app sees (the flow on screen, a form's submit, the recipes and the
 * types of their requests), so nothing else can send past a recipe (`sendChecked`
 * with no simulation of the steps before it, a step builder with no check of
 * the trove's owner). No route or component imports `internals/` at all
 * (internals.test.ts); this holds the state objects and the models to the
 * same door. Tests may reach past it.
 */
const RECIPES = '#lib/internals/recipes/';
const DOOR = 'src/lib/state/transactions/';

describe('src/lib/internals/recipes', () => {
	it('is imported by itself and by state/transactions, and by nothing else in src', () => {
		const violations = sources('src')
			.filter((file) => !file.startsWith('src/lib/internals/recipes/') && !file.startsWith(DOOR))
			.flatMap((file) =>
				specifiers(readFileSync(file, 'utf8'))
					.filter((specifier) => specifier.startsWith(RECIPES))
					.map((specifier) => `${file}: ${specifier}`)
			);
		expect(violations).toEqual([]);
	});

	it('is what the door re-exports the recipes and their requests from', () => {
		const door = specifiers(readFileSync(`${DOOR}index.ts`, 'utf8'));
		expect(door).toContain(`${RECIPES}index.js`);
		expect(door).toContain(`${RECIPES}types.js`);
	});
});
