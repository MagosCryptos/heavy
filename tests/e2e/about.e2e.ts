// The About modal shows and copies the build's URLs by origin only: the
// RPC, subgraph and Safe URLs carry API keys.

import { test, expect, env } from './fixtures';

// The long path segments and query values of the keyed URLs
const SECRETS = [env.PUBLIC_CHAIN_RPC_URL, env.PUBLIC_SUBGRAPH_URL, env.PUBLIC_SAFE_API_URL]
	.filter((url): url is string => !!url)
	.flatMap((url) => {
		const parsed = new URL(url);
		return [...parsed.pathname.split('/'), ...parsed.searchParams.values()];
	})
	.filter((part) => part.length >= 20);

test('shows and copies the build without its keys', async ({
	watched: page,
	context
}, testInfo) => {
	test.skip(SECRETS.length === 0, 'no keyed URL in .env to look for');
	await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
		origin: new URL(testInfo.project.use.baseURL!).origin
	});
	await page.goto('');
	await page.locator('.app-footer button', { hasText: 'About' }).click();
	const dialog = page.getByRole('dialog', { name: 'About Heavy' });
	await expect(dialog).toBeVisible();

	const row = (label: string) =>
		dialog.locator('.row', { has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) });
	await expect(row('RPC').locator('dd')).toHaveText(new URL(env.PUBLIC_CHAIN_RPC_URL!).origin);
	await expect(row('Subgraph').locator('dd')).toHaveText(new URL(env.PUBLIC_SUBGRAPH_URL!).origin);
	await expect(row('Commit \\(contracts\\)').locator('a')).toHaveAttribute(
		'href',
		/^https:\/\/github\.com\/liquity\/bold\/tree\/[0-9a-f]{40}$/
	);
	// Every configured contract, linked to the explorer
	await expect(dialog.locator('.table a[href*="/address/0x"]')).toHaveCount(10 + 3 * 11);

	const html = await dialog.innerHTML();
	for (const secret of SECRETS) expect(html).not.toContain(secret);

	await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
	await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
	const copied = await page.evaluate(() => navigator.clipboard.readText());
	for (const secret of SECRETS) expect(copied).not.toContain(secret);
	expect(JSON.parse(copied).branches).toHaveLength(3);

	await dialog.getByRole('button', { name: 'Change data sources' }).click();
	await expect(page.getByRole('dialog', { name: 'Data Sources' })).toBeVisible();
	await expect(dialog).toBeHidden();
});
