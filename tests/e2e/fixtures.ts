// Shared pieces of the Playwright browser tests: the `watched` page, which
// fails a test on an uncaught error or a CSP violation. The test wallet and
// the state overrides are in wallet.ts, which tests/codecept uses as well.

import { test as base, expect, type Page } from '@playwright/test';

import { passHeads } from './wallet';

export {
	env,
	RPC_URL,
	installTestWallet,
	connect,
	sent,
	signed,
	overrideState,
	passHeads,
	branchAboveCcr,
	collateralHeld,
	type TypedData
} from './wallet';

/**
 * The page fixture, with what it must not do: throw uncaught or break the
 * CSP. Both are checked when the test ends.
 */
export const test = base.extend<{ watched: Page }>({
	watched: async ({ page }, use) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message.slice(0, 200)));
		await page.addInitScript(() => {
			const w = window as unknown as { __csp: string[] };
			w.__csp = [];
			document.addEventListener('securitypolicyviolation', (e) =>
				w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)
			);
		});
		await passHeads(page.context());
		await use(page);
		const csp = await page
			.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])
			.catch(() => []);
		expect(csp, 'CSP violations').toEqual([]);
		expect(errors, 'uncaught errors').toEqual([]);
		await page.context().unrouteAll({ behavior: 'ignoreErrors' });
	}
});

export { expect };
