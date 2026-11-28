// People who hold a loan close it: with BOLD from the wallet, or from the
// collateral, part of which the zapper sells for the BOLD. Each journey acts
// as a real mainnet account whose loan the zapper receives (see accounts.ts),
// starts at the dashboard, and moves only by clicking what the page shows. The
// wallet records what it is asked and never sends.

import { expect } from '@playwright/test';
import { decodeFunctionData, erc20Abi } from 'viem';
import { LeverageLSTZapper } from '../../../../src/lib/internals/abi/LeverageLSTZapper';
import { env } from '../../../e2e/wallet';
import { ETH_CHEAP, LIVE_READS_SEC, WSTETH_ZAPPED, openLoanFromDashboard } from './accounts';

Feature('Loans you hold: closing');

const WAD = 10n ** 18n;
const TABS = { role: 'tablist' };
const DIALOG = { role: 'dialog' };
const REVIEW_NOTE = 'Check these figures. Nothing is sent until you confirm.';
const CLOSE_BUTTON = 'Close Loan & Withdraw Collateral';
const UNDERSTOOD = 'I understand that this will close my loan and return my collateral';
const FROM_COLLATERAL = 'Repay from collateral (no BOLD needed)';

type Tx = { to: string; data: `0x${string}`; value?: string };

const lower = (key: string) => env[key]!.toLowerCase();

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'an ETH borrower closes with too little BOLD, gets enough, and is asked to approve the debt and a margin',
	async ({ I }) => {
		// 1,000 BOLD in the wallet, against a debt of about 116,000
		const owner = await I.haveTestWallet({
			address: ETH_CHEAP.owner,
			branchAboveCcr: 0,
			bold: { balance: '1000' }
		});
		openLoanFromDashboard(I, ETH_CHEAP);
		I.click('Close Loan', TABS);

		I.waitForText('Insufficient BOLD balance', LIVE_READS_SEC, 'main');
		I.see('Or repay from collateral instead', 'main');
		I.click(UNDERSTOOD, 'main');
		I.waitForButtonDisabled(CLOSE_BUTTON, LIVE_READS_SEC);

		// BOLD reaches the wallet while the page is open, a transfer from elsewhere
		await I.haveChainState({ bold: { owner, balance: '200000' } });
		I.waitForButtonEnabled(CLOSE_BUTTON, LIVE_READS_SEC);
		I.dontSee('Insufficient BOLD balance', 'main');
		I.seeWalletNotAsked();

		// The zapper pulls the BOLD, so it is approved for the debt first, with
		// room for the interest that accrues until the close lands
		// What the close repays and returns, to confirm before the wallet is asked
		I.click(CLOSE_BUTTON, 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.see('from your wallet', DIALOG);
		I.see('Approve BOLD', DIALOG);
		const debt = Number((await I.grabFigure('Debt repaid')).replace(/[^\d.]/g, ''));
		I.click('Confirm', DIALOG);
		const [approval] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(approval!.to.toLowerCase()).toBe(lower('PUBLIC_CONTRACT_BOLD_TOKEN'));
		const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: approval!.data });
		expect(functionName).toBe('approve');
		expect(String(args![0]).toLowerCase()).toBe(lower('PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER'));
		const approved = Number((args![1] as bigint) / WAD);
		expect(approved).toBeGreaterThan(debt);
		expect(approved).toBeLessThan(debt * 1.11);
	}
);

Scenario(
	'a wstETH borrower with no BOLD closes from the collateral, and is asked with nothing to approve',
	async ({ I }) => {
		// No BOLD in the wallet, and Balancer holds plenty of wstETH to lend
		await I.haveTestWallet({
			address: WSTETH_ZAPPED.owner,
			branchAboveCcr: 1,
			bold: { balance: '0' },
			balancerHolds: { branchId: 1, amount: '100000' }
		});
		openLoanFromDashboard(I, WSTETH_ZAPPED);
		I.click('Close Loan', TABS);
		I.waitForText('Insufficient BOLD balance', LIVE_READS_SEC, 'main');

		// From the collateral: part of it is sold for the BOLD
		I.click(FROM_COLLATERAL, 'main');
		I.see('Part of your collateral is swapped to BOLD to clear the debt', 'main');
		I.dontSee('Insufficient BOLD balance', 'main');
		I.click(UNDERSTOOD, 'main');
		I.waitForButtonEnabled(CLOSE_BUTTON, LIVE_READS_SEC);
		I.seeWalletNotAsked();

		I.click(CLOSE_BUTTON, 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.see('Collateral sold to repay it', DIALOG);
		I.dontSee('Approve BOLD', DIALOG);
		I.click('Confirm', DIALOG);
		const [close] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(close!.to.toLowerCase()).toBe(lower('PUBLIC_COLL_1_CONTRACT_LEVERAGE_ZAPPER'));
		const { functionName, args } = decodeFunctionData({
			abi: LeverageLSTZapper,
			data: close!.data
		});
		expect(functionName).toBe('closeTroveFromCollateral');
		expect(args![0]).toBe(WSTETH_ZAPPED.troveId);
	}
);
