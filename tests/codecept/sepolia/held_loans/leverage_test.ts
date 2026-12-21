// People who hold a leveraged loan change its leverage. The zapper does it in
// one transaction: it flash-loans the collateral from Balancer and swaps
// through the BOLD/USDC Curve pool, at terms quoted before the review. Each
// journey acts as a Sepolia account whose loan the zapper receives (see
// accounts.ts), starts at the dashboard, and moves only by clicking what the
// page shows. The wallet records what it is asked and never sends.

import { expect } from '@playwright/test';
import { decodeFunctionData } from 'viem';
import { LeverageLSTZapper } from '../../../../src/lib/internals/abi/LeverageLSTZapper';
import { env } from '../../../e2e/wallet';
import { LIVE_READS_SEC, RETH_ZAPPED, WSTETH_LEVERED, openLoanFromDashboard } from './accounts';

Feature('Loans you hold: leverage');

const DIALOG = { role: 'dialog' };
const TABS = { role: 'tablist' };
const REVIEW_NOTE = 'Check these figures. Nothing is sent until you confirm.';
const SWAP_ACCEPTED = 'I understand what this swap gives up and want to proceed';

type Tx = { to: string; data: `0x${string}`; value?: string };

const zapperOf = (branchId: 1 | 2) =>
	env[`PUBLIC_COLL_${branchId}_CONTRACT_LEVERAGE_ZAPPER`]!.toLowerCase();

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a wstETH borrower levers up, BOLD falls under its peg during the review, and Start again takes a fresh quote',
	async ({ I }) => {
		// Balancer holds plenty of wstETH, whatever its vault holds today
		await I.haveTestWallet({
			address: WSTETH_LEVERED.owner,
			branchAboveCcr: 1,
			balancerHolds: { branchId: 1, amount: '100000' }
		});
		openLoanFromDashboard(I, WSTETH_LEVERED);
		// Listed once the chain says the leverage zapper holds the loan
		I.waitForText('Leverage', LIVE_READS_SEC, TABS);
		I.click('Leverage', TABS);

		I.moveSlider('Target leverage', '2');
		I.waitForText('Increasing Leverage', LIVE_READS_SEC, 'main');
		I.waitForFigure('Price Impact', /\d/, LIVE_READS_SEC);
		I.waitForButtonEnabled('Increase to 2.0x', LIVE_READS_SEC);
		I.click('Increase to 2.0x', 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);

		// Someone sells BOLD into the pool the swap goes through, until 1000 BOLD
		// buys about 945 USDC: the quote now buys too little collateral
		await I.haveChainState({ boldUnderPeg: true });
		I.click('Confirm', DIALOG);
		I.waitForText('The price moved since it was quoted', LIVE_READS_SEC, DIALOG);
		I.see('Start again', DIALOG);
		I.dontSee('Retry', DIALOG);
		I.seeWalletNotAsked();

		// Back on the form, which quotes again at the new price. It buys the
		// wstETH about 6% over the oracle, which the page says, and has accepted
		// before the change may be sent
		I.click('Start again', DIALOG);
		I.dontSeeElement(DIALOG);
		I.waitForText('Bought over the oracle price', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled('Increase to 2.0x', LIVE_READS_SEC);
		I.click(SWAP_ACCEPTED, 'main');
		I.waitForButtonEnabled('Increase to 2.0x', LIVE_READS_SEC);
		I.click('Increase to 2.0x', 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.click('Confirm', DIALOG);
		const [lever] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(lever!.to.toLowerCase()).toBe(zapperOf(1));
		const { functionName, args } = decodeFunctionData({
			abi: LeverageLSTZapper,
			data: lever!.data
		});
		expect(functionName).toBe('leverUpTrove');
		expect(args![0]).toMatchObject({ troveId: WSTETH_LEVERED.troveId });
	}
);

Scenario(
	'an rETH borrower levers down, Balancer lends its rETH out during the review, and the reason shows before the wallet',
	async ({ I }) => {
		// Balancer holds plenty of rETH to begin with
		await I.haveTestWallet({
			address: RETH_ZAPPED.owner,
			branchAboveCcr: 2,
			balancerHolds: { branchId: 2, amount: '1000' }
		});
		openLoanFromDashboard(I, RETH_ZAPPED);
		// Listed once the chain says the leverage zapper holds the loan
		I.waitForText('Leverage', LIVE_READS_SEC, TABS);
		I.click('Leverage', TABS);

		I.moveSlider('Target leverage', '1.5');
		I.waitForText('Decreasing Leverage', LIVE_READS_SEC, 'main');
		I.waitForButtonEnabled('Decrease to 1.5x', LIVE_READS_SEC);
		I.click('Decrease to 1.5x', 'main');
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);

		// Someone else's flash loans leave the vault 0.1 rETH, far less than this
		// one borrows: the simulation reverts, and says why in a sentence
		await I.haveChainState({ balancerHolds: { branchId: 2, amount: '0.1' } });
		I.click('Confirm', DIALOG);
		I.waitForText(
			'Balancer, which lends the collateral, holds less of it than this flash loan asks for.',
			LIVE_READS_SEC,
			DIALOG
		);
		I.dontSee('BAL#528', DIALOG);
		I.seeWalletNotAsked();

		// The form takes the quote again, and says how much the vault holds now
		I.click('Start again', DIALOG);
		I.waitForText('Too much to flash-loan', LIVE_READS_SEC, 'main');
		I.see('Balancer, which lends it, holds 0.1000 RETH', 'main');
		I.waitForButtonDisabled('Decrease to 1.5x', LIVE_READS_SEC);
	}
);
