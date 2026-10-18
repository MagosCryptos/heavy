// A stored RPC override is checked against the chain at boot, and none applies
// on a shared gateway path, where another site can write this origin's storage.

import { test, expect, env } from './fixtures';
import type { Page, Route } from '@playwright/test';

const STORED_RPC = 'https://eth.drpc.org/';
const CORS = {
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'content-type'
};

/** An "RPC" on a host the CSP allows, that answers eth_chainId with Sepolia's */
async function serveSepolia(page: Page, requests: string[]) {
	await page.route(`${STORED_RPC}**`, async (route: Route) => {
		requests.push(route.request().url());
		if (route.request().method() === 'OPTIONS') {
			return route.fulfill({ status: 204, headers: CORS });
		}
		const { id, method } = route.request().postDataJSON() ?? {};
		const body =
			method === 'eth_chainId'
				? { jsonrpc: '2.0', id, result: '0xaa36a7' }
				: { jsonrpc: '2.0', id, error: { code: -32000, message: 'stub' } };
		await route.fulfill({ status: 200, headers: CORS, json: body });
	});
}

test('drops a stored RPC that serves another chain, and says why', async ({
	watched: page
}, testInfo) => {
	test.skip(testInfo.project.name === 'ipfs', 'a shared gateway path uses no stored RPC');
	const requests: string[] = [];
	await serveSepolia(page, requests);
	await page.goto('');
	await page.evaluate((url) => localStorage.setItem('heavy:rpc-override', url), STORED_RPC);

	// This load uses the stored RPC, finds it serves Sepolia, removes it and reloads
	await page.reload();

	const banner = page.locator('.info-banner', { hasText: 'Your own RPC was removed' });
	await expect(banner).toContainText('It serves chain 11155111, not chain 1.');
	await expect(banner).toContainText("The app's RPC is in use again.");
	expect(await page.evaluate(() => localStorage.getItem('heavy:rpc-override'))).toBeNull();
	expect(requests.length).toBeGreaterThan(0);

	// Back on the app's own RPC: the dashboard reads, and no more calls go to the stored one
	const settled = requests.length;
	await expect(page.locator('h1').first()).not.toBeEmpty();
	await page.waitForTimeout(2000);
	expect(requests.length).toBe(settled);
	await page.reload();
	await expect(page.locator('.info-banner', { hasText: 'Your own RPC was removed' })).toHaveCount(
		0
	);
});

test('uses no stored RPC on a shared gateway path', async ({ watched: page }, testInfo) => {
	test.skip(testInfo.project.name !== 'ipfs', 'only a path gateway ignores it');
	const requests: string[] = [];
	await serveSepolia(page, requests);
	await page.goto('');
	await page.evaluate((url) => localStorage.setItem('heavy:rpc-override', url), STORED_RPC);
	const ownRpcHost = new URL(env.PUBLIC_CHAIN_RPC_URL!).host;
	const read = page.waitForRequest((request) => new URL(request.url()).host === ownRpcHost);

	await page.reload();

	// The app reads through its own RPC, and never asks the stored one
	await read;
	await page.waitForTimeout(1500);
	expect(requests).toEqual([]);
	// The warning about the gateway is the one banner, with no RPC removed
	await expect(page.locator('.info-banner', { hasText: 'shared IPFS gateway path' })).toBeVisible();
	await expect(page.locator('.info-banner', { hasText: 'Your own RPC was removed' })).toHaveCount(
		0
	);
});
