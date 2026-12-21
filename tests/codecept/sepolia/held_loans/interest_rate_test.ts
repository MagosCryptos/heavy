// People who hold a loan change its interest rate: themselves, which inside
// 7 days of the last change pays a fee, or by handing it to a delegate, whose
// batch sets it. Each journey acts as a Sepolia account that holds one
// (see accounts.ts), starts at the dashboard, and moves only by clicking what
// the page shows. The wallet records what it is asked and never sends.

import { expect } from '@playwright/test';
import { decodeFunctionData } from 'viem';
import { BorrowerOperations } from '../../../../src/lib/internals/abi/BorrowerOperations';
import { env } from '../../../e2e/wallet';
import { DELEGATE, short } from '../loans/accounts';
import { ETH_BATCHED, LIVE_READS_SEC, WSTETH_ZAPPED, openLoanFromDashboard } from './accounts';

Feature('Loans you hold: the interest rate');

const DIALOG = { role: 'dialog' };
const TABS = { role: 'tablist' };
// What a modal with a summary to confirm says
const REVIEW_NOTE = 'Check these figures. Nothing is sent until you confirm.';

type Tx = { to: string; data: `0x${string}`; value?: string };
// A delegate no list names goes by its address, shortened, as the chain gives it (lowercase)
const DELEGATE_NAME = short(DELEGATE.toLowerCase());

const lower = (key: string) => env[key]!.toLowerCase();

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a wstETH borrower who changed the rate yesterday changes it again, is told what that costs, and is asked',
	async ({ I }) => {
		// The rate last changed 12 hours ago, whenever this runs
		await I.haveTestWallet({
			address: WSTETH_ZAPPED.owner,
			branchAboveCcr: 1,
			rateChanged: { branchId: 1, troveId: String(WSTETH_ZAPPED.troveId), days: '0.5' }
		});
		openLoanFromDashboard(I, WSTETH_ZAPPED);
		I.click('Interest Rate', TABS);

		I.fillField('New Interest Rate', '7');
		I.waitForText('This change is not free', LIVE_READS_SEC, 'main');
		I.see('The last rate change on this loan was under 7 days ago', 'main');
		I.see('Waiting 6d', 'main');
		I.waitForFigure('Upfront Fee', /[1-9][\d,]*(\.\d+)?\s+BOLD/, LIVE_READS_SEC);
		I.seeWalletNotAsked();

		// The fee is shown once more, to confirm, before the wallet is asked
		I.waitForButtonEnabled('Update Interest Rate', LIVE_READS_SEC);
		I.click('Update Interest Rate', 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.see('→ 7.00%', DIALOG);
		I.see('added to your debt', DIALOG);
		I.seeWalletNotAsked();
		I.click('Confirm', DIALOG);
		const [adjust] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(adjust!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS'));
		const { functionName, args } = decodeFunctionData({
			abi: BorrowerOperations,
			data: adjust!.data
		});
		expect(functionName).toBe('adjustTroveInterestRate');
		// troveId, the new rate, the two hints, and the most it may pay up front
		expect(args!.slice(0, 2)).toEqual([WSTETH_ZAPPED.troveId, 7n * 10n ** 16n]);
		expect(args![4]).toBeGreaterThan(0n);
	}
);

Scenario(
	'an ETH borrower in a batch switches to another delegate, told what it costs, and is asked',
	async ({ I }) => {
		// The loan is in another delegate's batch; Sepolia's list of known delegates
		// is empty, so the borrower pastes the fixtures' DELEGATE's address
		await I.haveTestWallet({ address: ETH_BATCHED.owner, branchAboveCcr: 0 });
		openLoanFromDashboard(I, ETH_BATCHED);
		I.click('Interest Rate', TABS);

		// Another delegate, by its address, once the modal has read its batch
		I.click('Delegate', 'main');
		I.click('Choose a delegate', 'main');
		I.waitForText('Select Interest Rate Delegate', LIVE_READS_SEC, DIALOG);
		I.fillField('Search delegates by name or address', DELEGATE);
		I.waitForText('Custom Delegate', LIVE_READS_SEC, DIALOG);
		I.click({ role: 'button', name: 'Choose' }, DIALOG);
		I.dontSeeElement(DIALOG);
		I.see(DELEGATE_NAME, 'main');
		I.see('Delegating is not free', 'main');
		I.waitForFigure('Upfront Fee', /[1-9][\d,]*(\.\d+)?\s+BOLD/, LIVE_READS_SEC);

		// A summary first, then the switch
		I.click('Set Delegate', 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.see('Switch Interest Rate Delegate', DIALOG);
		I.see(DELEGATE_NAME, DIALOG);
		I.seeWalletNotAsked();
		I.click('Confirm', DIALOG);
		const [toSwitch] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(toSwitch!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_0_CONTRACT_BORROWER_OPERATIONS'));
		const { functionName, args } = decodeFunctionData({
			abi: BorrowerOperations,
			data: toSwitch!.data
		});
		expect(functionName).toBe('switchBatchManager');
		expect(args![0]).toBe(ETH_BATCHED.troveId);
		expect(args!.map((a) => String(a).toLowerCase())).toContain(DELEGATE.toLowerCase());
	}
);

// A sent transaction holds the modal open until it is mined, and the test
// wallet's never are: leaving the batch is a visit of its own
Scenario(
	'an ETH borrower in a batch leaves it for a rate of their own, which is free, and is asked',
	async ({ I }) => {
		await I.haveTestWallet({ address: ETH_BATCHED.owner, branchAboveCcr: 0 });
		openLoanFromDashboard(I, ETH_BATCHED);
		I.click('Interest Rate', TABS);

		// Manual, the batch's rate kept: free, whenever the last change was
		I.waitForText('Leaving your delegate at its current rate is free', LIVE_READS_SEC, 'main');
		I.see('No upfront fee', 'main');
		I.waitForButtonEnabled('Remove Delegate', LIVE_READS_SEC);
		I.seeWalletNotAsked();
		I.click('Remove Delegate', 'main');
		const [removal] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(removal!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_0_CONTRACT_BORROWER_OPERATIONS'));
		const { functionName, args } = decodeFunctionData({
			abi: BorrowerOperations,
			data: removal!.data
		});
		expect(functionName).toBe('removeFromBatch');
		expect(args![0]).toBe(ETH_BATCHED.troveId);
	}
);
