// A phone-width screen scrolls vertically only: no page has content wider
// than the 360px viewport.

import { numberToHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Page } from '@playwright/test';
import {
	test,
	expect,
	RPC_URL,
	installTestWallet,
	connect,
	overrideState,
	branchAboveCcr,
	collateralHeld
} from './fixtures';

const WAD = 10n ** 18n;

/** How much wider than the screen the page is */
const overflow = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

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

		expect(await overflow(page)).toBeLessThanOrEqual(0);
	});
}

// An alert quotes what the RPC said, and a node names a state by its hash: 66
// characters with nowhere to break
test('an alert that quotes the RPC stays within the screen', async ({
	watched: page,
	context
}, testInfo) => {
	test.skip(testInfo.project.name === 'ipfs', 'same page at the root');
	await page.setViewportSize({ width: 360, height: 800 });
	const { address } = privateKeyToAccount(generatePrivateKey());
	await overrideState(context, {
		[address]: { balance: numberToHex(WAD) },
		...collateralHeld(1, address, 100n * WAD),
		...branchAboveCcr(1)
	});
	await installTestWallet(context, address);
	await page.goto('borrow/wsteth/');
	await connect(page);
	const [collateral, borrow, rate] = await page.locator('input[inputmode="decimal"]').all();
	await collateral!.fill('10');
	await borrow!.fill('2500');
	await rate!.fill('5');
	const submit = page.getByRole('button', { name: 'Open Borrow Position' });
	await expect(submit).toBeEnabled();

	const state = `0x${'5e'.repeat(32)}`;
	const message = `missing trie node ${state} (path )`;
	const rpc = (url: URL) =>
		url.href.startsWith(RPC_URL) || url.hostname === 'rpc.walletconnect.org';
	await page.route(rpc, async (route) => {
		const { id, method } = route.request().postDataJSON() ?? {};
		if (method !== 'eth_call') return route.fallback();
		await route.fulfill({
			headers: { 'access-control-allow-origin': '*' },
			json: { jsonrpc: '2.0', id, error: { code: -32000, message } }
		});
	});
	await submit.click();

	await expect(page.locator('.alert.error', { hasText: state })).toBeVisible();
	expect(await overflow(page)).toBeLessThanOrEqual(0);
});
