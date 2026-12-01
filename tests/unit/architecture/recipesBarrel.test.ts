import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

/**
 * `internals/recipes/index.ts` is what the door hands a page of the recipes
 * (`state/transactions/index.ts` re-exports it), and it has been how a page
 * reached a chain read (`getCollateralSurplus`) and two rules
 * (`resolveClaimRewards`, `unstakeVoteEffect`) that happened to be written in
 * a recipe's file. A read belongs to a reader, a rule to `protocol/rules.ts`,
 * and a page gets either through a state object or a model. So the barrel
 * exports recipes, and nothing else.
 */
const BARREL = 'src/lib/internals/recipes/index.ts';

describe('internals/recipes/index.ts', () => {
	it('exports recipes and nothing else', () => {
		const source = readFileSync(BARREL, 'utf8');
		const exported = [...source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}/g)].flatMap((match) =>
			match[1]!
				.split(',')
				.map((name) => name.trim())
				.filter(Boolean)
		);

		expect(exported.length).toBeGreaterThan(10);
		expect(exported.filter((name) => !name.endsWith('Recipe'))).toEqual([]);
	});
});
