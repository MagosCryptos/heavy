import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

/**
 * `transactions/flows/index.ts` is how a page reaches the flows, and it has
 * been how a page reached a chain read (`getCollateralSurplus`) and two rules
 * (`resolveClaimRewards`, `unstakeVoteEffect`) that happened to be written in
 * a flow's file. A read belongs to `internals/`, a rule to `protocol/rules.ts`,
 * and a page gets either through a state object or a model. So the barrel exports
 * flows, and nothing else.
 */
const BARREL = 'src/lib/transactions/flows/index.ts';

describe('transactions/flows/index.ts', () => {
	it('exports flows and nothing else', () => {
		const source = readFileSync(BARREL, 'utf8');
		const exported = [...source.matchAll(/export\s*(?:type\s*)?\{([^}]*)\}/g)].flatMap((match) =>
			match[1]!
				.split(',')
				.map((name) => name.trim())
				.filter(Boolean)
		);

		expect(exported.length).toBeGreaterThan(10);
		expect(exported.filter((name) => !name.endsWith('Flow'))).toEqual([]);
	});
});
