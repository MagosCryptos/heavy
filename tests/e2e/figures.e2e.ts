// A page keeps the figures it shows while it reads them again, once a block
// and once a minute: each read put a spinner or "..." where they were. Here
// the reads after the first are never answered, so what a page puts in a
// figure's place meanwhile stays there to be seen.

import { test, expect, RPC_URL } from './fixtures';

const PAGES = [
	{ path: '', figures: 'every branch’s stats' },
	{ path: 'earn/', figures: 'the pools' },
	{ path: `account/?address=0x${'0'.repeat(36)}dEaD`, figures: 'an account’s holdings' }
];

for (const { path, figures } of PAGES) {
	test(`keeps ${figures} on screen while /${path} reads them again`, async ({
		watched: page
	}, testInfo) => {
		test.skip(testInfo.project.name === 'ipfs', 'the same pages at another path');
		await page.clock.install();
		await page.goto(path);
		const main = page.locator('main');
		// Figures, and nothing left to wait for
		await expect(main).toContainText(/\d\.\d/);
		await expect(main).not.toContainText(/Loading|\.\.\./);
		await expect(main.locator('.loading-spinner')).toHaveCount(0);
		await page.waitForLoadState('networkidle');
		const shown = await main.innerText();

		// The chain still says which block is its latest, and nothing else
		let unanswered = 0;
		await page.route(`${RPC_URL}**`, async (route) => {
			const body: unknown = route.request().postDataJSON();
			const calls = [body].flat() as ({ method?: string } | null)[];
			if (!calls.some((call) => call?.method === 'eth_call')) return route.fallback();
			unanswered += 1;
		});
		await page.clock.fastForward(61_000);
		await expect.poll(() => unanswered).toBeGreaterThan(0);
		// Long enough to show, and well within a request's own deadline
		await page.waitForTimeout(1500);

		expect(await main.innerText()).toBe(shown);
	});
}
