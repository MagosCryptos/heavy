// What a depositor's pages show of the deposits while liquidations land, on
// Sepolia: someone else's loan liquidated against a pool halves every deposit
// in it, and a page left open has to follow. The journey starts at the
// dashboard and moves only by clicking what the page shows; the wallet is
// never asked (see accounts.ts for who acts).

import { amountIn } from '../../helpers/AppHelper';
import { DEPOSITOR, LIVE_READS_SEC } from './accounts';

Feature('Earn: deposits shown');

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a depositor keeps the dashboard open while the wstETH pool is liquidated, then the Earn list while the rETH pool is',
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR });
		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();

		// The dashboard's card for the wstETH deposit (its pool shown as WSTETH)
		I.waitForText('Earn Position', LIVE_READS_SEC, 'main');
		const wsteth = amountIn(await I.grabFigure('Deposited', 'WSTETH'));
		await I.haveChainState({ poolLiquidated: 1 });
		I.waitForFigureNear('Deposited', wsteth / 2, { inside: 'WSTETH', sec: LIVE_READS_SEC });

		// The Earn list, from the top bar, shows the halved deposit, and follows
		// the next liquidation while it is open
		I.click('Earn', 'header');
		I.waitForText('APR (7d avg)', LIVE_READS_SEC, 'main');
		I.waitForFigureNear('Your Deposit', wsteth / 2, {
			inside: 'wstETH Stability Pool',
			sec: LIVE_READS_SEC
		});
		const reth = amountIn(await I.grabFigure('Your Deposit', 'rETH Stability Pool'));
		await I.haveChainState({ poolLiquidated: 2 });
		I.waitForFigureNear('Your Deposit', reth / 2, {
			inside: 'rETH Stability Pool',
			sec: LIVE_READS_SEC
		});
		I.seeWalletNotAsked();
	}
);

Scenario(
	'a depositor keeps the Account page open while the wstETH pool is liquidated',
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR });
		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Account', 'header');

		// Its own positions, the wstETH deposit among them (its pool shown as WSTETH)
		I.waitForText('Earn Position', LIVE_READS_SEC, 'main');
		const wsteth = amountIn(await I.grabFigure('Deposited', 'WSTETH'));
		await I.haveChainState({ poolLiquidated: 1 });
		I.waitForFigureNear('Deposited', wsteth / 2, { inside: 'WSTETH', sec: LIVE_READS_SEC });
		I.seeWalletNotAsked();
	}
);
