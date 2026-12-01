import { describe, it } from 'vitest';
import type { UpdateLeverageRequest } from '#lib/internals/recipes/types.js';
import type { UnstakingStrategy } from '#lib/internals/protocol/rules.js';

/**
 * Requests and strategies that can't be built wrong (backlog 5.3). The
 * checks are the @ts-expect-error lines, which `bun run check` enforces: an
 * expected error that doesn't happen fails it. A lever-up used to fall back
 * to an uncapped fee and a lever-down to a minimum of 0 BOLD when the
 * amount was left out, and a strategy could both reset and reallocate.
 */

const base = {
	recipeId: 'updateLeverage',
	account: '0x1111111111111111111111111111111111111111',
	branchId: 0,
	troveId: '0x2a',
	flashLoanAmount: 1n
} as const;

describe('request and strategy types', () => {
	it('take each variant only with its own amounts', () => {
		const up: UpdateLeverageRequest = {
			...base,
			direction: 'up',
			boldAmount: 2n,
			maxUpfrontFee: 3n
		};
		const down: UpdateLeverageRequest = { ...base, direction: 'down', minBoldAmount: 4n };

		// @ts-expect-error a lever-up without its fee cap
		const uncapped: UpdateLeverageRequest = { ...base, direction: 'up', boldAmount: 2n };
		// @ts-expect-error a lever-down without its minimum
		const unbounded: UpdateLeverageRequest = { ...base, direction: 'down' };
		const mixed: UpdateLeverageRequest = {
			...base,
			direction: 'down',
			minBoldAmount: 4n,
			// @ts-expect-error a lever-down borrows nothing
			boldAmount: 2n
		};

		const reallocate: UnstakingStrategy = { kind: 'reallocate', allocations: [] };
		// @ts-expect-error a reallocation without its allocations
		const empty: UnstakingStrategy = { kind: 'reallocate' };
		// @ts-expect-error the old shape, which could reset and reallocate at once
		const both: UnstakingStrategy = { needsReallocation: true, needsResetOnly: true };

		// Nothing to assert when it runs: the checks are the lines above
		void [up, down, uncapped, unbounded, mixed, reallocate, empty, both];
	});
});
