// A borrower who would rather not manage the interest rate lets a delegate
// do it: the loan joins the delegate's batch, which sets the rate, and the
// loan names none of its own. Sepolia's list of known delegates is empty, so
// the borrower pastes the address of one (the fixtures' DELEGATE), which the
// app looks up on the chain. A batch asks more collateral of a loan than a
// manual rate does (MCR + BCR), which the form says before the wallet is
// asked. The journey starts at the dashboard and moves only by clicking and
// typing; the wallet records what it is asked and never sends.

import { expect } from '@playwright/test';
import { locate } from 'codeceptjs';
import { decodeFunctionData } from 'viem';
import { LeverageWETHZapper } from '../../../../src/lib/internals/abi/LeverageWETHZapper';
import { env } from '../../../e2e/wallet';
import { DELEGATE, short } from './accounts';

Feature('Loans: letting a delegate set the rate');

const WAD = 10n ** 18n;
const GAS_DEPOSIT = 375n * 10n ** 14n; // 0.0375 ETH
const ZAPPER = env.PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER!.toLowerCase();
// Under /ipfs/bafytest the whole journey stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';

const ETHEREUM_ROW = locate('tr').withText('Ethereum');
const DEPOSIT_FIELD = 'Deposit Collateral';
const BORROW_FIELD = 'Borrow BOLD';
const RATE_FIELD = 'Interest Rate';
const OPEN_BUTTON = 'Open Borrow Position';
const DIALOG = { role: 'dialog' };
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

type Tx = { to: string; data: `0x${string}`; value?: string };
// A delegate no list names goes by its address, shortened, as the chain gives it (lowercase)
const DELEGATE_NAME = short(DELEGATE.toLowerCase());

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a borrower pastes a delegate, finds a batch needs more collateral, and is asked to open in its batch',
	async ({ I }) => {
		// The ETH branch is kept clear of Safety Mode, which refuses an open that
		// doesn't restore it: this journey is about the form
		const owner = await I.haveTestWallet({ ethBalance: '5', branchAboveCcr: 0 });

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.waitForRowText('Ethereum', /\$[\d,]+\.\d\d/);
		const price = Number(
			/\$([\d,]+\.\d\d)/.exec(await I.grabTextFrom(ETHEREUM_ROW))![1]!.replace(/,/g, '')
		);
		I.click('Borrow', ETHEREUM_ROW);
		I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);

		// The delegate, by its address, once the modal has read its batch from
		// the chain
		I.fillField(DEPOSIT_FIELD, '2');
		I.click('Delegate', 'main');
		I.click('Choose a delegate', 'main');
		I.waitForText('Select Interest Rate Delegate', LIVE_READS_SEC, DIALOG);
		I.fillField('Search delegates by name or address', DELEGATE);
		I.waitForText('Custom Delegate', LIVE_READS_SEC, DIALOG);
		I.see(DELEGATE_NAME, DIALOG);
		I.click({ role: 'button', name: 'Choose' }, DIALOG);
		I.dontSeeElement(DIALOG);
		I.see(DELEGATE_NAME, 'main');
		I.see('Rate:', 'main');

		// The loan would open at the delegate's own rate, which the page still
		// says after a look at what another would do, typed in
		const delegateRate = await I.grabFigure(RATE_FIELD, 'Loan Summary');
		expect(delegateRate).toMatch(/^\d+\.\d\d\s*%$/);
		I.click('Manual', 'main');
		I.fillField(RATE_FIELD, '33');
		expect(await I.grabFigure(RATE_FIELD, 'Loan Summary')).toMatch(/^33\.00/);
		I.click('Delegate', 'main');
		expect(await I.grabFigure(RATE_FIELD, 'Loan Summary')).toBe(delegateRate);

		// A debt the collateral covers 1.15 times over: a manual rate would let it
		// open (MCR is 110%), but a batch asks 120%
		I.fillField(BORROW_FIELD, String(Math.floor((2 * price) / 1.15)));
		I.waitForText('Not enough collateral for a batch', LIVE_READS_SEC);
		I.see('Loans in a batch need a collateral ratio of at least 120%', 'main');
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);

		// Less debt, and the batch takes it
		I.click('2,000', 'main');
		I.dontSee('Not enough collateral for a batch');
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.seeWalletNotAsked();

		// The loan joins the delegate's batch, with no rate of its own
		I.click(OPEN_BUTTON);
		const [open] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(open!.to.toLowerCase()).toBe(ZAPPER);
		// The collateral travels as ETH, with the gas deposit
		expect(BigInt(open!.value!)).toBe(2n * WAD + GAS_DEPOSIT);
		const { functionName, args } = decodeFunctionData({
			abi: LeverageWETHZapper,
			data: open!.data
		});
		expect(functionName).toBe('openTroveWithRawETH');
		const params = args![0] as Record<string, unknown> & { batchManager: string };
		expect(params.batchManager.toLowerCase()).toBe(DELEGATE.toLowerCase());
		expect(params).toMatchObject({
			owner,
			boldAmount: 2000n * WAD,
			annualInterestRate: 0n
		});
	}
);
