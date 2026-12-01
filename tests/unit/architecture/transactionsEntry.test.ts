import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { pastTheIndex, sources } from './sources';

/**
 * `src/lib/transactions/` is how the app sends: `index.ts` is all of it a
 * page, a component or a model sees (`txContext`, `FlowAction`, the flows and
 * the types of their requests). What sends a write, approves, signs a permit,
 * waits for a receipt or builds a flow's steps is the directory's own, so
 * nothing outside can send past a flow (`sendChecked` with no simulation of
 * the steps before it, a step builder with no check of the trove's owner).
 * Tests may.
 */
const TRANSACTIONS = 'src/lib/transactions';

describe('src/lib/transactions', () => {
	it('is imported through its index from everywhere else in src', () => {
		const violations = sources('src')
			.filter((file) => !file.startsWith(`${TRANSACTIONS}/`))
			.flatMap((file) =>
				pastTheIndex(TRANSACTIONS, file, readFileSync(file, 'utf8')).map(
					(specifier) => `${file}: ${specifier}`
				)
			);
		expect(violations).toEqual([]);
	});
});
