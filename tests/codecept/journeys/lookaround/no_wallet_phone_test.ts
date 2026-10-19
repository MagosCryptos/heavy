// A visitor with no wallet looks around on a phone: the top bar's links give
// way to the bottom bar, which moves between every page, and the footer's
// About stays reachable above it. The pages themselves are the desktop tour's.

import { locate } from 'codeceptjs';

Feature('Look around: no wallet, on a phone');

// Under /ipfs/bafytest the whole tour stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
// The desktop navigation says 'Dashboard' where this one says 'Home'
const BOTTOM_BAR = locate('nav').withText('Home');
const TOP_NAVIGATION = locate('nav').withText('Dashboard');

After(({ I }) => I.seeNoPageErrors());

Scenario('a visitor moves between the pages with the bottom bar', async ({ I }) => {
	I.resizeWindow(390, 844);

	I.amOnPage('/');
	I.see('Total BOLD Minted');
	I.seeElement(BOTTOM_BAR);
	I.dontSeeElement(TOP_NAVIGATION);

	I.click('Borrow', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);
	I.see('Borrow BOLD');

	I.click('Multiply', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/multiply/eth/`);
	I.see('Leverage ETH');

	I.click('Earn', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/earn/`);
	I.waitForText('ETH Stability Pool', 40);

	I.click('Stake', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/stake/`);
	I.see('Stake LQTY');

	I.click('Redeem', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/redeem/`);
	I.see('Redeem BOLD');

	I.click('Account', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/account/`);
	I.see('Connect your wallet to view your balances and positions.');

	// Home again, and the footer's About, which sits above the bar
	I.click('Home', BOTTOM_BAR);
	I.seeCurrentPathEquals(`${PREFIX}/`);
	I.click('About');
	I.waitForText('Where your address goes');
	I.pressKey('Escape');
	I.dontSee('Where your address goes');
});
