// A Safe's signer looks around: arrives at the dashboard, connects from the
// positions card, opens one of the Safe's loans and reads its tabs, then goes
// through Earn, Stake, Redeem and Account as that account, disconnects from the
// Account page, comes back through the top bar and leaves through the wallet
// menu. The wallet is connected as a real mainnet Safe (accounts.ts), so what
// the pages show is what that account holds. The app tells a Safe from another account
// only when a transaction starts, so a tour that presses nothing sees the same
// pages an ordinary account would, with this account's data in them; the
// wallet must end the tour never having been asked for anything.

import { expect } from '@playwright/test';
import { locate } from 'codeceptjs';
import { getAddress } from 'viem';
import { SAFE, SAFE_SHORT } from './accounts';

Feature('Look around: a Safe wallet');

// Under /ipfs/bafytest the whole tour stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
const NAVIGATION = 'nav';
const TOP_BAR = 'header';
const WALLET_MENU = locate('[role="menu"]');
const YOUR_POSITIONS = locate('section').withText('Your Positions');
// A card's collateral icon is titled with its symbol: 'ETH' is also inside 'WSTETH'
const LOAN_CARD = (collateral: string) =>
	locate('a')
		.withText('Borrow Position')
		.withDescendant(locate('div').withAttr({ title: collateral }));
const LOAN_TAB = (name: string) => locate('[role="tab"]').withText(name);
const POOL_CARD = (name: string) => locate('a').withText(`${name} Stability Pool`);
const STAKE_CARD = (text: string) => locate('a').withText(text);
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a Safe signer connects, reads its loans, pools, stake and balances, and leaves',
	async ({ I }) => {
		// A wallet that is the Safe's address; the app asks it for accounts only
		// when the page asks it to connect
		await I.haveTestWallet({ address: SAFE });

		// The dashboard, no wallet yet
		I.amOnPage('/');
		I.see('Connect your wallet to view your positions');

		// Connecting from the positions card
		I.click('Connect Wallet', YOUR_POSITIONS);
		I.chooseTestWalletInModal();
		I.waitForText('Borrow Position', LIVE_READS_SEC);
		I.dontSee('Connect your wallet to view your positions');
		// The top bar shows the account instead of the Connect button
		I.see(SAFE_SHORT, TOP_BAR);
		I.dontSee('Connect Wallet', TOP_BAR);

		// A loan on each of the three branches, as the cards on the dashboard
		I.seeElement(LOAN_CARD('ETH'));
		I.seeElement(LOAN_CARD('WSTETH'));
		I.seeElement(LOAN_CARD('RETH'));

		// Opening the wstETH loan, and reading its other tabs without pressing anything
		I.click(LOAN_CARD('WSTETH'));
		I.seeCurrentPathEquals(`${PREFIX}/loan/colldebt/`);
		I.waitForText('Manage Loan', LIVE_READS_SEC);
		I.waitForFigure('Liquidation Price', /\$\s*\d/, LIVE_READS_SEC);
		I.see('Owner');
		I.see(SAFE_SHORT);
		I.click(LOAN_TAB('Interest Rate'));
		I.seeCurrentPathEquals(`${PREFIX}/loan/rate/`);
		I.waitForText('Rate Change Summary', LIVE_READS_SEC);
		I.click(LOAN_TAB('Close Loan'));
		I.seeCurrentPathEquals(`${PREFIX}/loan/close/`);
		I.waitForText('Close Loan Summary', LIVE_READS_SEC);

		// Earn: the pools, and a deposit page of one of them that asks for no wallet
		I.click('Earn', NAVIGATION);
		I.seeCurrentPathEquals(`${PREFIX}/earn/`);
		I.waitForText('ETH Stability Pool', LIVE_READS_SEC);
		I.click(POOL_CARD('rETH'));
		I.seeCurrentPathEquals(`${PREFIX}/earn/reth/`);
		I.waitForFigure('Pool APR', /\d+\.\d\s*%/, LIVE_READS_SEC);
		I.see('Your Deposit');
		I.dontSee('Connect Wallet');

		// Stake: the hub and the vote page know the account
		I.click('Stake', NAVIGATION);
		I.seeCurrentPathEquals(`${PREFIX}/stake/`);
		I.waitForText('Your Stake', LIVE_READS_SEC);
		I.dontSee('Connect your wallet to stake, claim, and vote.');
		I.click(STAKE_CARD('Allocate voting power'));
		I.seeCurrentPathEquals(`${PREFIX}/stake/vote/`);
		I.waitForText('Voting Epoch', LIVE_READS_SEC);
		I.dontSee('Connect a wallet to vote.');

		// Redeem: the form offers the redemption, not a Connect button
		I.click('Redeem', NAVIGATION);
		I.seeCurrentPathEquals(`${PREFIX}/redeem/`);
		I.waitForText('Redeem Amount', LIVE_READS_SEC);
		I.dontSee('Connect Wallet');

		// Account: the Safe's own address, its balances and its loans
		I.click('Account', NAVIGATION);
		I.seeCurrentPathEquals(`${PREFIX}/account/`);
		I.waitForText('Token Balances', LIVE_READS_SEC);
		I.see(SAFE_SHORT);
		I.see('Positions');
		I.waitForText('Rocket Pool ETH', LIVE_READS_SEC);

		// Disconnecting from the Account page: it asks for a wallet again, and the
		// top bar offers Connect instead of the account
		I.click('Disconnect', 'main');
		I.waitForText('Connect your wallet to view your balances and positions.');
		I.dontSee(SAFE_SHORT, TOP_BAR);

		// Coming back through the top bar, and the wallet menu there: the address
		// copies, the explorer link names the account, Disconnect leaves
		I.click('Connect Wallet', TOP_BAR);
		I.chooseTestWalletInModal();
		I.waitForText('Token Balances', LIVE_READS_SEC);
		I.click(SAFE_SHORT, TOP_BAR);
		I.see('Copy address');
		const explorer = await I.grabAttributeFrom(locate('a').withText('View on explorer'), 'href');
		expect(explorer).toBe(`https://etherscan.io/address/${getAddress(SAFE)}`);
		I.click('Copy address');
		I.see('Address copied');
		I.pressKey('Escape');
		I.dontSee('Address copied');
		I.click(SAFE_SHORT, TOP_BAR);
		I.click('Disconnect', WALLET_MENU);
		I.waitForText('Connect your wallet to view your balances and positions.');
		I.see('Connect Wallet', TOP_BAR);

		// Nothing the tour did asked the wallet for a transaction or a signature
		await I.seeWalletNotAsked();
	}
);
