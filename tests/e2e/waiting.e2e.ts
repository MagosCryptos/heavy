// An account with a transaction sent and not yet mined, from this app or any
// other. The app keeps no record of what it sent, so the chain's pending
// nonce is what tells it: a banner says so, a new transaction is held until
// the person sends it anyway, and leaving the page while one is in flight
// asks first. The chain is told the fresh key has one waiting.

import { numberToHex, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Page } from '@playwright/test';
import {
	test,
	expect,
	installTestWallet,
	connect,
	overrideState,
	sent,
	branchAboveCcr
} from './fixtures';

const WAD = 10n ** 18n;

/** A fresh key with 100 ETH and one transaction waiting to be mined, connected on /borrow/eth/ */
async function connectWithOneWaiting(
	page: Page,
	context: Parameters<typeof overrideState>[0],
	waiting = 1
) {
	const owner = privateKeyToAccount(generatePrivateKey());
	const chain = await overrideState(
		context,
		{ [owner.address]: { balance: numberToHex(100n * WAD) as Hex }, ...branchAboveCcr(0) },
		{ waiting: { [owner.address]: waiting } }
	);
	await installTestWallet(context, owner.address);
	await page.goto('borrow/eth/');
	await connect(page);
	return { chain, owner };
}

async function submitLoan(page: Page) {
	const [collateral, borrow, rate] = await page.locator('input[inputmode="decimal"]').all();
	await collateral!.fill('10');
	await borrow!.fill('2500');
	await rate!.fill('5');
	const submit = page.getByRole('button', { name: 'Open Borrow Position' });
	await expect(submit).toBeEnabled();
	await submit.click();
}

test('holds a loan behind a waiting transaction until Send anyway, then asks before leaving', async ({
	watched: page,
	context
}) => {
	await connectWithOneWaiting(page, context);
	await expect(
		page
			.locator('.info-banner')
			.filter({ hasText: 'A transaction from this account is still waiting to be mined.' })
	).toBeVisible();

	await submitLoan(page);
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('This one would queue behind it');
	expect(await sent(page)).toHaveLength(0);

	await dialog.getByRole('button', { name: 'Send anyway' }).click();
	await expect.poll(async () => (await sent(page)).length).toBe(1);

	// The test wallet only records what it is asked to send, so it is never
	// mined: the page is left with it in flight
	const leaving = new Promise<string>((resolve) =>
		page.once('dialog', (prompt) => {
			resolve(prompt.type());
			void prompt.dismiss();
		})
	);
	await page.close({ runBeforeUnload: true });
	expect(await leaving).toBe('beforeunload');
});

test('ends the held loan with Start again once the waiting transaction lands', async ({
	watched: page,
	context
}) => {
	const { chain, owner } = await connectWithOneWaiting(page, context);
	await submitLoan(page);
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('This one would queue behind it');

	// Mined: its nonce is spent, so the mined count goes up by one
	chain.change({}, { waiting: {}, mined: { [owner.address]: 1 } });

	// The held flow and the banner count again once a block. The chain here
	// holds still, so no head is pushed and the beat is the app's own timer,
	// 12 s apart: the first of them is skipped when the head the chain is
	// held at was pushed within the 12 s before it, so two of them at most
	await expect(dialog).toContainText('has been mined. Start again', { timeout: 30_000 });
	await expect(dialog.getByRole('button', { name: 'Start again' })).toBeVisible();
	await expect(page.locator('.info-banner').filter({ hasText: 'waiting to be mined' })).toHaveCount(
		0,
		{ timeout: 20_000 }
	);
	expect(await sent(page)).toHaveLength(0);
});

// The banner counted when the account connected; one sent from another app
// after that held the loan, and once it was cancelled nothing said so
test('shows the banner after Cancel on a loan held behind a transaction sent since connecting', async ({
	watched: page,
	context
}) => {
	const { chain, owner } = await connectWithOneWaiting(page, context, 0);
	const banner = page.locator('.info-banner').filter({ hasText: 'waiting to be mined' });
	await expect(banner).toHaveCount(0);

	chain.change({}, { waiting: { [owner.address]: 1 } });
	await submitLoan(page);
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('This one would queue behind it');
	await dialog.getByRole('button', { name: 'Cancel' }).click();

	await expect(dialog).toHaveCount(0);
	await expect(banner).toBeVisible();
	expect(await sent(page)).toHaveLength(0);
});
