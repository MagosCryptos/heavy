// A form with no wallet connected offers to connect one where its submit
// button goes (the page's own button, besides the top bar's), and offers no
// submit that would do nothing.

import { test, expect } from './fixtures';

const FORMS = [
	{ path: 'borrow/eth/', submit: 'Open Borrow Position' },
	{ path: 'borrow/wsteth/', submit: 'Open Borrow Position' },
	{ path: 'multiply/eth/', submit: 'Open Leveraged Position' },
	{ path: 'earn/eth/', submit: 'Deposit BOLD' },
	{ path: 'stake/stake/', submit: 'Stake LQTY' },
	{ path: 'stake/unstake/', submit: 'Unstake LQTY' },
	{ path: 'stake/claim/', submit: 'Claim All Rewards' },
	{ path: 'redeem/', submit: 'Redeem BOLD' }
];

for (const { path, submit } of FORMS) {
	test(`/${path} offers to connect a wallet instead of ${submit}`, async ({ watched: page }) => {
		await page.goto(path);
		await expect(page.locator('h1').first()).not.toBeEmpty();

		// The top bar's button and the form's own
		await expect(page.getByRole('button', { name: 'Connect Wallet' })).toHaveCount(2);
		await expect(page.getByRole('button', { name: submit })).toHaveCount(0);
	});
}
