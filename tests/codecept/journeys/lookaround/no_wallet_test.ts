// A visitor with no wallet looks around: every page of the top navigation in
// turn, one level into each that has one (a pool, the vote, Redeem's advanced
// settings), then another account by its address, and last where an address
// goes. Nothing is typed into a loan form and no wallet is installed, so
// nothing could be asked of one. Every move is a click or a keystroke on what
// the page shows; the only address opened is the site's own.

import { locate } from 'codeceptjs';
import { SAFE, SAFE_SHORT } from './accounts';

Feature('Look around: no wallet');

// Under /ipfs/bafytest the whole tour stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
const NAVIGATION = 'nav';
const POOL_CARD = (name: string) => locate('a').withText(`${name} Stability Pool`);
const STAKE_CARD = (text: string) => locate('a').withText(text);
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

After(({ I }) => I.seeNoPageErrors());

Scenario('a visitor looks through every page, then reads another account', async ({ I }) => {
	// The dashboard: what the protocol holds, and the prompt for a wallet
	I.amOnPage('/');
	I.see('Dashboard');
	I.see('Total BOLD Minted');
	I.see('Connect your wallet to view your positions');
	I.waitForRowText('Ethereum', /\$[\d,]+\.\d\d/);
	I.waitForRowText('Rocket Pool ETH', '83.3%');

	// Borrow, as the navigation offers it: the form and what a rate costs
	I.click('Borrow', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);
	I.see('Borrow BOLD');
	I.waitForText('Redeemable before you', LIVE_READS_SEC);

	// Multiply: the same collateral, leveraged
	I.click('Multiply', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/multiply/eth/`);
	I.see('Leverage ETH');
	I.see('Or set a liquidation price');

	// Earn: the three pools, then one of them
	I.click('Earn', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/earn/`);
	I.waitForText('ETH Stability Pool', LIVE_READS_SEC);
	I.see('rETH Stability Pool');
	I.see('wstETH Stability Pool');
	I.click(POOL_CARD('wstETH'));
	I.seeCurrentPathEquals(`${PREFIX}/earn/wsteth/`);
	I.waitForFigure('Pool APR', /\d+\.\d\s*%/, LIVE_READS_SEC);
	I.see('Your Deposit');

	// Stake: the hub asks for a wallet, and the vote page shows what is being
	// voted on all the same
	I.click('Stake', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/stake/`);
	I.see('Connect your wallet to stake, claim, and vote.');
	I.click(STAKE_CARD('Allocate voting power'));
	I.seeCurrentPathEquals(`${PREFIX}/stake/vote/`);
	I.waitForText('Voting Epoch', LIVE_READS_SEC);
	I.see('Connect a wallet to vote.');

	// Redeem: the form, and the setting behind Advanced Settings
	I.click('Redeem', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/redeem/`);
	I.see('Redeem BOLD');
	I.dontSee('Max Iterations Per Collateral');
	I.click('Advanced Settings');
	I.see('Max Iterations Per Collateral');

	// Account: nothing to show for nobody, but anyone's can be looked up
	I.click('Account', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/account/`);
	I.see('Connect your wallet to view your balances and positions.');
	I.fillField('0x…', SAFE);
	I.click('View', 'main');
	I.waitForText('Borrow Position', LIVE_READS_SEC);
	I.see(SAFE_SHORT);
	I.see('Token Balances');
	I.dontSee('Connect your wallet to view your balances and positions.');

	// Last, where that address went
	I.click('About');
	I.waitForText('Where your address goes');
	I.see('look up an account');
	I.pressKey('Escape');
	I.dontSee('Where your address goes');
});
