// People who hold a loan change it: more collateral and more debt. Each
// journey acts as an account the Sepolia fixtures made, which holds the loan
// (see accounts.ts), starts at the dashboard, opens the loan from its card,
// and moves only by clicking what the page shows. The wallet records what it
// is asked and never sends, so a journey ends where the wallet is asked.
//
// On wstETH a loan opened on BorrowerOperations itself is adjusted there,
// which pulls added collateral by allowance.

import { expect } from '@playwright/test';
import { decodeFunctionData, erc20Abi } from 'viem';
import { env } from '../../../e2e/wallet';
import { LIVE_READS_SEC, WSTETH_DIRECT, openLoanFromDashboard } from './accounts';

Feature('Loans you hold: collateral and debt');

const WAD = 10n ** 18n;
const ADD_BUTTON = 'Add to Position';

type Tx = { to: string; data: `0x${string}`; value?: string };

const lower = (key: string) => env[key]!.toLowerCase();

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a wstETH borrower adds more than they hold, adds what they hold, and is asked to approve exactly that',
	async ({ I }) => {
		// 2 wstETH in the wallet, none of it approved. The branch is kept clear of
		// Safety Mode: this journey is about the form
		await I.haveTestWallet({
			address: WSTETH_DIRECT.owner,
			branchAboveCcr: 1,
			collateral: { branchId: 1, balance: '2' }
		});
		openLoanFromDashboard(I, WSTETH_DIRECT);

		// More collateral than the wallet holds: the form says so and holds back
		I.fillField('Add Collateral', '3');
		I.fillField('Borrow More', '1000');
		I.waitForText('Insufficient WSTETH balance', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled(ADD_BUTTON, LIVE_READS_SEC);

		// What it holds, and the preview follows
		I.fillField('Add Collateral', '2');
		I.dontSee('Insufficient WSTETH balance', 'main');
		I.waitForFigure('Upfront Fee', /\d\s+BOLD/, LIVE_READS_SEC);
		I.waitForButtonEnabled(ADD_BUTTON, LIVE_READS_SEC);
		I.seeWalletNotAsked();

		// Two steps, the approval first: BorrowerOperations may spend exactly the 2
		I.click(ADD_BUTTON);
		I.waitForText('Approve WSTETH', LIVE_READS_SEC);
		I.see('Deposit & Borrow');
		const [approval] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(approval!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_1_CONTRACT_COLL_TOKEN'));
		const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: approval!.data });
		expect(functionName).toBe('approve');
		expect(String(args![0]).toLowerCase()).toBe(
			lower('PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS')
		);
		expect(args![1]).toBe(2n * WAD);
	}
);
