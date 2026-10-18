// Every prerendered page loads into the app shell with a heading, without an
// uncaught error or a CSP violation, at the root and under /ipfs/bafytest/.

import { existsSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { test, expect } from './fixtures';

const BUILD = 'build';
if (!existsSync(join(BUILD, 'index.html'))) {
	throw new Error('No build/: run `bun run build` before `bun run e2e`');
}

function pages(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return pages(path);
		return name === 'index.html' ? [dir === BUILD ? '' : `${relative(BUILD, dir)}/`] : [];
	});
}

// Paths relative to the base URL, so they stay under the IPFS prefix
const PATHS = [...pages(BUILD).sort(), 'loan/?coll=1&trove=123', 'loan/close/?coll=1&trove=123'];

for (const path of PATHS) {
	test(`loads /${path}`, async ({ watched: page }) => {
		const response = await page.goto(path);
		expect(response?.status()).toBe(200);
		await expect(page.locator('.app-shell')).toBeVisible();
		await expect(page.locator('h1').first()).not.toBeEmpty();
		await expect(page).not.toHaveTitle(/not found|went wrong/i);
		// Let the page's first reads land, so an error they throw is caught
		await page.waitForLoadState('networkidle');
	});
}

// One static <title> named every page the same in the tab, the history and a
// bookmark. Each page's heading names it, and the pages that share a heading
// (the loan tabs, one borrow form per collateral) say which they are.
test('gives every page its own title', async ({ watched: page }) => {
	test.setTimeout(180_000);
	const titles = new Map<string, string>();
	// A page with a query string is the same page: one title per pathname
	for (const path of PATHS.filter((path) => !path.includes('?'))) {
		await page.goto(path);
		await expect(page.locator('h1').first()).not.toBeEmpty();
		const title = await page.title();
		expect(title, `/${path}`).toMatch(/ - MagosCryptos$/);
		// By where it ended up: sBOLD's page, with sBOLD off, shows the earn page
		titles.set(new URL(page.url()).pathname, title);
	}
	const byTitle = new Map<string, string[]>();
	for (const [path, title] of titles) byTitle.set(title, [...(byTitle.get(title) ?? []), path]);
	const shared = [...byTitle].filter(([, paths]) => paths.length > 1);
	expect(shared).toEqual([]);
});

test('shows the not-found page for an unknown path', async ({ watched: page }, testInfo) => {
	// 404.html can't load its assets under a path prefix (README, Deploying)
	test.skip(testInfo.project.name === 'ipfs', 'known: 404.html under a path prefix');
	const response = await page.goto('no-such-page/');
	expect(response?.status()).toBe(404);
	await expect(page.locator('h1').first()).toHaveText('Page not found');
});
