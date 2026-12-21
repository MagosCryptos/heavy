// A phone-width screen scrolls vertically only: no page has content wider
// than the 360px viewport.

import { test, expect } from './fixtures';

const PAGES = [
	'',
	'earn/',
	'borrow/eth/',
	'multiply/eth/',
	'stake/',
	'stake/vote/',
	'redeem/',
	'account/'
];

for (const path of PAGES) {
	test(`/${path} has no horizontal scroll at 360px`, async ({ watched: page }, testInfo) => {
		// The layout doesn't depend on the path prefix
		test.skip(testInfo.project.name === 'ipfs', 'same page at the root');
		await page.setViewportSize({ width: 360, height: 800 });
		await page.goto(path);
		await expect(page.locator('h1').first()).not.toBeEmpty();
		// Let the cards and their data render
		await page.waitForLoadState('networkidle');

		const { scroll, client } = await page.evaluate(() => ({
			scroll: document.documentElement.scrollWidth,
			client: document.documentElement.clientWidth
		}));
		expect(scroll).toBeLessThanOrEqual(client);
	});
}
