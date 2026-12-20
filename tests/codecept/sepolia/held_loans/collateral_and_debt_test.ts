// People who hold a loan change it: more collateral and more debt, or less of
// both. Each journey acts as a Sepolia account that holds one (see
// accounts.ts), starts at the dashboard, opens the loan from its card, and
// moves only by clicking what the page shows. The wallet records what it is
// asked and never sends, so a journey ends where the wallet is asked.
//
// Who takes what differs by branch: on wstETH and rETH the loan goes straight
// to BorrowerOperations, which pulls added collateral by allowance and burns
// repaid BOLD without one. On ETH a repayment alone goes to BorrowerOperations
// too, with nothing to approve; one that moves ETH with it goes through the
// zapper, which pulls the BOLD by allowance.

import { expect } from '@playwright/test';
import { decodeFunctionData, erc20Abi } from 'viem';
import { BorrowerOperations } from '../../../../src/lib/internals/abi/BorrowerOperations';
import { env } from '../../../e2e/wallet';
import {
	ETH_ZAPPED,
	LIVE_READS_SEC,
	RETH_ZAPPED,
	WSTETH_DIRECT,
	openLoanFromDashboard
} from './accounts';

Feature('Loans you hold: collateral and debt');

const WAD = 10n ** 18n;
const ADD_BUTTON = 'Add to Position';
const REMOVE_BUTTON = 'Remove from Position';
const UPDATE_TABS = { role: 'tabpanel', name: 'Update Loan' };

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

Scenario(
	'an rETH borrower repays more BOLD than they hold, gets some, and repays and withdraws with nothing to approve',
	async ({ I }) => {
		// 500 BOLD in the wallet, whatever the account really holds
		const owner = await I.haveTestWallet({
			address: RETH_ZAPPED.owner,
			branchAboveCcr: 2,
			bold: { balance: '500' }
		});
		openLoanFromDashboard(I, RETH_ZAPPED);

		I.click('Remove', UPDATE_TABS);
		I.fillField('Repay Debt', '1000');
		I.waitForText('Insufficient BOLD balance', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled(REMOVE_BUTTON, LIVE_READS_SEC);

		// BOLD reaches the wallet while the page is open, a transfer from elsewhere
		await I.haveChainState({ bold: { owner, balance: '5000' } });
		I.waitForButtonEnabled(REMOVE_BUTTON, LIVE_READS_SEC);
		I.dontSee('Insufficient BOLD balance', 'main');

		I.fillField('Remove Collateral', '1');
		I.waitForButtonEnabled(REMOVE_BUTTON, LIVE_READS_SEC);
		I.click(REMOVE_BUTTON);

		// One step: BorrowerOperations burns the BOLD itself, so nothing is approved
		const [adjust] = (await I.waitForSentTransactions(1)) as Tx[];
		I.dontSee('Approve BOLD');
		expect(adjust!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_2_CONTRACT_BORROWER_OPERATIONS'));
		const { functionName, args } = decodeFunctionData({
			abi: BorrowerOperations,
			data: adjust!.data
		});
		expect(functionName).toBe('adjustTrove');
		// troveId, collChange, isCollIncrease, boldChange, isDebtIncrease, maxUpfrontFee
		expect(args!.slice(0, 5)).toEqual([RETH_ZAPPED.troveId, WAD, false, 1000n * WAD, false]);
	}
);

Scenario(
	'with the ETH branch in Safety Mode, borrowing more is refused with the reason, and a repayment goes ahead after one no in the wallet',
	async ({ I }) => {
		// The branch far under its critical ratio, 10,000 BOLD in the wallet, and
		// a wallet that refuses the first transaction it is asked for
		await I.haveTestWallet({
			address: ETH_ZAPPED.owner,
			branchUnderCcr: 0,
			bold: { balance: '10000' },
			refuseTransactions: 1
		});
		openLoanFromDashboard(I, ETH_ZAPPED);
		I.see('The ETH branch is in Safety Mode');

		// More debt lowers the branch's ratio further: refused, with the reason
		I.fillField('Borrow More', '1000');
		I.waitForText('Branch collateral ratio too low', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled(ADD_BUTTON, LIVE_READS_SEC);

		// Repaying raises it, and goes ahead
		I.click('Remove', UPDATE_TABS);
		I.fillField('Repay Debt', '1000');
		I.dontSee('Branch collateral ratio too low', 'main');
		I.waitForButtonEnabled(REMOVE_BUTTON, LIVE_READS_SEC);
		I.click(REMOVE_BUTTON);

		// A repayment alone goes straight to BorrowerOperations, which burns the
		// BOLD from the wallet: one transaction, nothing to approve, and the
		// wallet says no
		const [refused] = (await I.waitForRefusedTransactions(1)) as Tx[];
		I.waitForText('Rejected in your wallet', LIVE_READS_SEC);
		I.dontSee('Approve BOLD');
		expect(refused!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_0_CONTRACT_BORROWER_OPERATIONS'));

		// Retry asks again, for the same repayment
		I.click('Retry');
		const [repayment] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(repayment!.data).toBe(refused!.data);
		const { functionName, args } = decodeFunctionData({
			abi: BorrowerOperations,
			data: repayment!.data
		});
		expect(functionName).toBe('adjustTrove');
		// troveId, collChange, isCollIncrease, boldChange, isDebtIncrease, maxUpfrontFee
		expect(args!.slice(0, 5)).toEqual([ETH_ZAPPED.troveId, 0n, false, 1000n * WAD, false]);
	}
);
