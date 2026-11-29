// A first-time visitor opens a loan, and connects a wallet last: reads the
// dashboard, takes the Ethereum row's Borrow button, tries another collateral
// and comes back, sizes a loan with no wallet at all, connects where the
// form's submit button would be, finds out what the wallet doesn't allow, puts
// it right, and presses the button until the wallet is asked for exactly what
// was typed. Every move is a click or a keystroke on what the page shows; the
// only address opened is the site's own.

import { expect } from '@playwright/test';
import { locate } from 'codeceptjs';
import { decodeFunctionData } from 'viem';
import { LeverageWETHZapper } from '../../../../src/lib/internals/abi/LeverageWETHZapper';
import { env } from '../../../e2e/wallet';

Feature('Loans: a first loan');

const WAD = 10n ** 18n;
const GAS_DEPOSIT = 375n * 10n ** 14n; // 0.0375 ETH
const ZAPPER = env.PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER!.toLowerCase();
// Under /ipfs/bafytest the whole journey stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';

const ETHEREUM_ROW = locate('tr').withText('Ethereum');
const COLLATERAL_OPTION = (name: string) => locate('[role="option"]').withText(name);
const DEPOSIT_FIELD = 'Deposit Collateral';
const BORROW_FIELD = 'Borrow BOLD';
const RATE_FIELD = 'Interest Rate';
const OPEN_BUTTON = 'Open Borrow Position';
// The form's own suggested amount, which is also the protocol's minimum debt
const SUGGESTED_DEBT = '2,000';
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a visitor reads the dashboard, sizes an ETH loan, and connects last to open it',
	async ({ I }) => {
		// A wallet that holds 5 ETH. It only connects when the page asks it to.
		// The ETH branch is kept clear of Safety Mode, which would refuse the open:
		// this journey is about the form, not about the branch's ratio
		const owner = await I.haveTestWallet({ ethBalance: '5', branchAboveCcr: 0 });

		// The dashboard, no wallet
		I.amOnPage('/');
		I.see('Dashboard');
		I.see('Total BOLD Minted');
		I.see('Connect your wallet to view your positions');

		// Reading the Borrow table: each collateral with its price and how much it
		// allows (the maximum LTV is the protocol's, so it doesn't move)
		I.waitForRowText('Ethereum', /\$[\d,]+\.\d\d/);
		I.waitForRowText('Ethereum', '90.9%');
		I.waitForRowText('Lido Staked ETH', '83.3%');
		I.waitForRowText('Rocket Pool ETH', '83.3%');

		// Borrowing against ETH, from its row
		I.click('Borrow', ETHEREUM_ROW);
		I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);
		I.see('Borrow BOLD');

		// Looking at another collateral, and coming back to ETH
		I.click('Ethereum');
		I.see('Avg rate');
		I.click(COLLATERAL_OPTION('Lido Staked ETH'));
		I.seeCurrentPathEquals(`${PREFIX}/borrow/wsteth/`);
		I.seeInField(DEPOSIT_FIELD, '');
		I.click('Lido Staked ETH');
		I.click(COLLATERAL_OPTION('Ethereum'));
		I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);

		// Sizing a loan without a wallet: the summary answers at once, and the form
		// offers to connect where its submit button would be
		I.fillField(DEPOSIT_FIELD, '10');
		I.fillField(BORROW_FIELD, '1500');
		I.fillField(RATE_FIELD, '4');
		I.waitForFigure('Loan to Value (LTV)', /\d/, LIVE_READS_SEC);
		I.waitForFigure('Liquidation Price', /\$\s*\d/);
		I.see('Low liquidation risk');
		I.dontSee(OPEN_BUTTON);

		// Connecting last, from the form
		I.click('Connect Wallet', 'form');
		I.chooseTestWalletInModal();

		// The wallet holds 5 ETH, not the 10 typed
		I.waitForText('Insufficient ETH balance', LIVE_READS_SEC);
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.fillField(DEPOSIT_FIELD, '4');
		I.dontSee('Insufficient ETH balance');

		// Still off, and the form doesn't say why: 1,500 BOLD is under the minimum
		I.waitForButtonDisabled(OPEN_BUTTON);
		I.click(SUGGESTED_DEBT);
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.waitForFigure('Upfront Fee', /\d.*BOLD/, LIVE_READS_SEC);

		// Pressing the button: the modal waits on the wallet, which was asked once,
		// for the zapper's raw-ETH open with what was typed
		I.click(OPEN_BUTTON);
		I.waitForText('Waiting for confirmation', LIVE_READS_SEC);
		const sent = await I.waitForSentTransactions(1);
		expect(sent, 'transactions the wallet was asked for').toHaveLength(1);
		const [tx] = sent;
		expect(tx!.to.toLowerCase()).toBe(ZAPPER);
		expect(BigInt((tx as unknown as { value: string }).value)).toBe(4n * WAD + GAS_DEPOSIT);
		const { functionName, args } = decodeFunctionData({ abi: LeverageWETHZapper, data: tx!.data });
		expect(functionName).toBe('openTroveWithRawETH');
		expect(args![0]).toMatchObject({
			owner,
			boldAmount: 2000n * WAD,
			annualInterestRate: 4n * 10n ** 16n
		});
	}
);
