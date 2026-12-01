import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { sources, specifiers } from './sources';

/**
 * `src/lib/internals/recipes/` is what sends: a write, an approval, a permit,
 * the steps of a recipe. `src/lib/state/transactions/` is all of it the rest
 * of the app sees: the flow context, which starts the recipe a request names,
 * a form's submit, and the types of the requests. So nothing else can send
 * past a recipe, or pair a request with another's (`sendChecked`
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

	it('hands the rest of the app the types of the requests, and no recipe', () => {
		const door = specifiers(readFileSync(`${DOOR}index.ts`, 'utf8'));
		expect(door.filter((specifier) => specifier.startsWith(RECIPES))).toEqual([
			`${RECIPES}types.js`
		]);
	});
});
