// A visitor with no wallet looks around: no wallet is installed, no Connect
// button is pressed and no account is looked up. The shell first (the gateway
// warning when the copy is served from a shared path), then every page of the
// top navigation in turn, one level into each that has one (a pool, the vote,
// Redeem's advanced settings), and last the About modal: where an address goes,
// what the build is configured with, and the Data sources modal behind it.
// Every move is a click on what the page shows; the only address opened is the
// site's own.

import { locate } from 'codeceptjs';
import { RPC_URL, env } from '../../../e2e/wallet';

Feature('Look around: no wallet');

// Under /ipfs/bafytest the whole tour stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
const NAVIGATION = 'nav';
const GATEWAY_WARNING = 'served from a shared IPFS gateway path';
const POOL_CARD = (name: string) => locate('a').withText(`${name} Stability Pool`);
const STAKE_CARD = (text: string) => locate('a').withText(text);
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

After(({ I }) => I.seeNoPageErrors());

Scenario('a visitor looks through every page', async ({ I }) => {
	// The dashboard: what the protocol holds, and the prompt for a wallet
	I.amOnPage('/');
	I.see('Dashboard');
	I.see('Total BOLD Minted');
	I.see('Connect your wallet to view your positions');
	I.waitForRowText('Ethereum', /\$[\d,]+\.\d\d/);
	I.waitForRowText('Rocket Pool ETH', '83.3%');

	// The shell. A copy served from a shared gateway path warns first, and the
	// warning goes away when dismissed; a copy on its own origin has none
	if (PREFIX) {
		I.see(GATEWAY_WARNING);
		I.click('×');
		I.dontSee(GATEWAY_WARNING);
	} else {
		I.dontSee(GATEWAY_WARNING);
	}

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

	// Account: nothing to show for nobody
	I.click('Account', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/account/`);
	I.see('Connect your wallet to view your balances and positions.');

	// Last, the About modal: where an address goes, and what the build holds
	I.click('About');
	I.waitForText('Where your address goes');
	I.see(`${env.PUBLIC_CHAIN_NAME} (${env.PUBLIC_CHAIN_ID})`);
	I.see(new URL(RPC_URL).origin);
	// Hosts and addresses only: the subgraph's URL carries the API key
	I.dontSee(new URL(env.PUBLIC_SUBGRAPH_URL!).pathname);
	I.see('BOLD_TOKEN');
	I.see(env.PUBLIC_CONTRACT_BOLD_TOKEN!.toLowerCase());

	// The Data sources modal behind it, left as it was found
	I.click('Change data sources');
	I.waitForText('Save & Reload');
	I.click('Cancel');
	I.dontSee('Save & Reload');
});
