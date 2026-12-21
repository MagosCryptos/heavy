// People who open a leveraged position on Multiply: the deposit, flash-loaned
// collateral on top of it, and the BOLD that buys that collateral back on an
// exchange, all in one transaction to the branch's zapper. The BOLD comes from
// a live quote, so the form waits for one, the modal shows its figures for a
// last look before the wallet is asked, and a quote the market has left
// behind can only be started again. Each journey starts at the dashboard,
// reaches Multiply from the top bar, and moves only by clicking. The wallet
// records what it is asked and never sends.

import { expect } from '@playwright/test';
import { locate } from 'codeceptjs';
import { decodeFunctionData, erc20Abi, zeroAddress } from 'viem';
import { LeverageWETHZapper } from '../../../../src/lib/internals/abi/LeverageWETHZapper';
import { LeverageLSTZapper } from '../../../../src/lib/internals/abi/LeverageLSTZapper';
import { env } from '../../../e2e/wallet';

Feature('Multiply: opening a leveraged position');

const WAD = 10n ** 18n;
// The zapper takes the gas compensation in ETH, whatever the collateral
const GAS_DEPOSIT = 375n * 10n ** 14n; // 0.0375 ETH
// Under /ipfs/bafytest the whole journey stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';

const DEPOSIT_FIELD = 'Deposit Collateral';
const RATE_FIELD = 'Interest Rate';
const OPEN_BUTTON = 'Open Leveraged Position';
const DIALOG = { role: 'dialog' };
// What the modal says over the review, once the flow's steps are built from the chain
const REVIEW_NOTE = 'Check these figures. Nothing is sent until you confirm.';
const SWAP_ACCEPTED = 'I understand what this swap gives up and want to proceed';
// Seconds the app may take for its live reads and the swap quote
const LIVE_READS_SEC = 40;

type Tx = { to: string; data: `0x${string}`; value?: string };

const zapperOf = (branchId: number) =>
	env[`PUBLIC_COLL_${branchId}_CONTRACT_LEVERAGE_ZAPPER`]!.toLowerCase();
// "8,975.98 BOLD" as 8975.98
const amountIn = (text: string) => Number(text.replace(/[^\d.]/g, ''));
// A row of the review the modal shows before the wallet is asked
const reviewRow = (term: string) => locate('div').withChild(locate('dt').withTextEquals(term));

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'an ETH holder levers 2 ETH to 3x, checks the figures in the review, and is asked to open',
	async ({ I }) => {
		// The ETH branch is kept clear of Safety Mode, which refuses an open that
		// doesn't restore it: this journey is about the form
		const owner = await I.haveTestWallet({ ethBalance: '5', branchAboveCcr: 0 });

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');
		I.seeCurrentPathEquals(`${PREFIX}/multiply/eth/`);
		I.see('Leverage ETH', 'h1');

		// 2 ETH at 3x: 4 ETH more is flash-loaned, and bought back with BOLD
		I.fillField(DEPOSIT_FIELD, '2');
		I.moveSlider('Leverage', '3');
		I.see('3.0x', 'main');
		I.fillField(RATE_FIELD, '6');
		I.waitForFigure('Total Exposure', /6\.0000\s+ETH/, LIVE_READS_SEC);
		// The quote is in once the swap's price impact shows, and the fee once it has a figure
		I.waitForFigure('Price Impact', /\d/, LIVE_READS_SEC);
		I.waitForFigure('Upfront Fee', /\d/, LIVE_READS_SEC);
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		const fee = amountIn(await I.grabFigure('Upfront Fee'));

		// A last look at what the quote signs, before anything is sent
		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.see('2.0000 ETH', reviewRow('Deposit'));
		I.see('6.0000 ETH', reviewRow('Total collateral'));
		const debt = amountIn(await I.grabTextFrom(reviewRow('Debt')));
		I.seeWalletNotAsked();

		// One transaction: the deposit and the gas deposit as ETH, the flash loan,
		// and the BOLD the review showed as debt, less the upfront fee on top
		I.click('Confirm', DIALOG);
		I.waitForText('Waiting for confirmation', LIVE_READS_SEC);
		const [open] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(open!.to.toLowerCase()).toBe(zapperOf(0));
		expect(BigInt(open!.value!)).toBe(2n * WAD + GAS_DEPOSIT);
		const { functionName, args } = decodeFunctionData({
			abi: LeverageWETHZapper,
			data: open!.data
		});
		expect(functionName).toBe('openLeveragedTroveWithRawETH');
		const params = args![0] as Record<string, unknown> & { boldAmount: bigint };
		expect(params).toMatchObject({
			owner,
			collAmount: 2n * WAD,
			flashLoanAmount: 4n * WAD,
			annualInterestRate: 6n * 10n ** 16n,
			batchManager: zeroAddress
		});
		// Both figures are shown to the cent
		expect(Math.abs(Number(params.boldAmount) / 1e18 - (debt - fee))).toBeLessThan(0.02);
	}
);

Scenario(
	'a wstETH holder picks it on Multiply, connects last, and is asked to approve exactly the deposit first',
	async ({ I }) => {
		// 2 wstETH, none of it approved for the zapper yet
		await I.haveTestWallet({
			ethBalance: '1',
			branchAboveCcr: 1,
			collateral: { branchId: 1, balance: '2' }
		});

		I.amOnPage('/');
		I.click('Multiply', 'header');
		I.click('Select Collateral', 'main');
		I.click('Lido Staked ETH', { role: 'listbox' });
		I.seeCurrentPathEquals(`${PREFIX}/multiply/wsteth/`);
		I.see('Leverage WSTETH', 'h1');

		// Sized before connecting, at the 2x the form starts at
		I.fillField(DEPOSIT_FIELD, '3');
		I.waitForFigure('Total Exposure', /6\.0000\s+WSTETH/, LIVE_READS_SEC);
		I.dontSee(OPEN_BUTTON);

		// The wallet holds 2, not the 3 typed
		I.click('Connect Wallet', 'main');
		I.chooseTestWalletInModal();
		I.waitForText('Insufficient WSTETH balance', LIVE_READS_SEC);
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.click('Max', 'main');
		I.waitForFigure('Total Exposure', /4\.0000\s+WSTETH/, LIVE_READS_SEC);
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);

		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.see('2.0000 WSTETH', reviewRow('Deposit'));
		I.click('Confirm', DIALOG);

		// The approval comes first, for exactly the 2 deposited, and the open waits behind it
		I.waitForText('Approve WSTETH', LIVE_READS_SEC);
		const [approval] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(approval!.to.toLowerCase()).toBe(env.PUBLIC_COLL_1_CONTRACT_COLL_TOKEN!.toLowerCase());
		const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: approval!.data });
		expect(functionName).toBe('approve');
		expect(String(args![0]).toLowerCase()).toBe(zapperOf(1));
		expect(args![1]).toBe(2n * WAD);
	}
);

Scenario(
	'an rETH holder who approved before says no once in the wallet, then retries the same open',
	async ({ I }) => {
		// 1.5 rETH, all of it approved: the open is the one step. At 2x it
		// flash-loans 1.5 rETH more from Balancer, whose vault on Sepolia held
		// 1,000,000 rETH on 2026-11-29 (a loan of more than it holds reverts with
		// BAL#528). The wallet refuses the first transaction it is asked for
		const owner = await I.haveTestWallet({
			ethBalance: '1',
			branchAboveCcr: 2,
			collateral: { branchId: 2, balance: '1.5', approved: '1.5' },
			refuseTransactions: 1
		});

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');
		I.click('Select Collateral', 'main');
		I.click('Rocket Pool ETH', { role: 'listbox' });
		I.seeCurrentPathEquals(`${PREFIX}/multiply/reth/`);

		I.fillField(DEPOSIT_FIELD, '1.5');
		I.fillField(RATE_FIELD, '7');
		I.waitForFigure('Price Impact', /\d/, LIVE_READS_SEC);
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.click('Confirm', DIALOG);

		// Saying no isn't the quote moving: the same terms can be sent again
		const [refused] = (await I.waitForRefusedTransactions(1)) as Tx[];
		expect(refused!.to.toLowerCase()).toBe(zapperOf(2));
		I.waitForText('Rejected in your wallet', LIVE_READS_SEC);
		I.dontSee('Start again', DIALOG);
		I.click('Retry', DIALOG);

		// The collateral comes from the allowance, so only the gas deposit is ETH
		I.waitForText('Waiting for confirmation', LIVE_READS_SEC);
		const [open] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(open!.to.toLowerCase()).toBe(zapperOf(2));
		expect(BigInt(open!.value!)).toBe(GAS_DEPOSIT);
		expect(open!.data).toBe(refused!.data);
		const { functionName, args } = decodeFunctionData({ abi: LeverageLSTZapper, data: open!.data });
		expect(functionName).toBe('openLeveragedTroveWithRawETH');
		expect(args![0]).toMatchObject({
			owner,
			collAmount: 15n * 10n ** 17n,
			flashLoanAmount: 15n * 10n ** 17n,
			annualInterestRate: 7n * 10n ** 16n
		});
	}
);

Scenario(
	'BOLD falls under its peg while the review is open: the swap no longer fills, and Start again takes a fresh quote',
	async ({ I }) => {
		await I.haveTestWallet({ ethBalance: '5', branchAboveCcr: 0 });

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');
		I.fillField(DEPOSIT_FIELD, '2');
		I.waitForFigure('Price Impact', /\d/, LIVE_READS_SEC);
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		const quotedDebt = amountIn(await I.grabTextFrom(reviewRow('Debt')));

		// Someone sells BOLD into the pool the swap goes through, until 1000 BOLD
		// buys about 945 USDC. The quote, taken at today's price, now buys too little
		await I.haveChainState({ boldUnderPeg: true });
		I.click('Confirm', DIALOG);

		// The simulation says so before the wallet is asked, and sending the same
		// terms again can't help, so the modal offers no Retry
		I.waitForText('The price moved since it was quoted', LIVE_READS_SEC);
		I.see('Start again', DIALOG);
		I.dontSee('Retry', DIALOG);
		I.seeWalletNotAsked();

		// Back on the form as it was typed, which takes a quote at the new price.
		// It buys the ETH about 6% over the oracle, which the page says, and has
		// accepted before the position may open
		I.click('Start again', DIALOG);
		I.dontSeeElement(DIALOG);
		I.seeInField(DEPOSIT_FIELD, '2');
		I.waitForText('Bought over the oracle price', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.click(SWAP_ACCEPTED, 'main');
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		const requotedDebt = amountIn(await I.grabTextFrom(reviewRow('Debt')));
		// BOLD at about $0.945 against about $1.00 live: the same collateral takes
		// more than 5% more of it
		expect(requotedDebt).toBeGreaterThan(quotedDebt * 1.015);

		I.click('Confirm', DIALOG);
		const [open] = (await I.waitForSentTransactions(1)) as Tx[];
		expect(open!.to.toLowerCase()).toBe(zapperOf(0));
		const { args } = decodeFunctionData({ abi: LeverageWETHZapper, data: open!.data });
		const { boldAmount } = args![0] as { boldAmount: bigint };
		expect(Number(boldAmount) / 1e18).toBeGreaterThan(quotedDebt);
	}
);

Scenario(
	'an rETH holder asks for more than Balancer can lend: the form says how much it holds, and a smaller deposit opens',
	async ({ I }) => {
		// Balancer's vault, which lends the extra rETH, holds 1.5 of it
		await I.haveTestWallet({
			ethBalance: '1',
			branchAboveCcr: 2,
			collateral: { branchId: 2, balance: '3', approved: '3' },
			balancerHolds: { branchId: 2, amount: '1.5' }
		});

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');
		I.click('Select Collateral', 'main');
		I.click('Rocket Pool ETH', { role: 'listbox' });
		I.seeCurrentPathEquals(`${PREFIX}/multiply/reth/`);

		// 2 rETH at 2x flash-loans 2 more
		I.fillField(DEPOSIT_FIELD, '2');
		I.waitForText('Too much to flash-loan', LIVE_READS_SEC, 'main');
		I.see('Balancer, which lends it, holds 1.5000 RETH', 'main');
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);

		// 1.4 flash-loans 1.4
		I.fillField(DEPOSIT_FIELD, '1.4');
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.dontSee('Too much to flash-loan', 'main');
		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);
		I.click('Confirm', DIALOG);
		const [open] = (await I.waitForSentTransactions(1)) as Tx[];
		const { args } = decodeFunctionData({ abi: LeverageLSTZapper, data: open!.data });
		expect(args![0]).toMatchObject({ flashLoanAmount: 14n * 10n ** 17n });
	}
);

Scenario(
	'Balancer lends its rETH out while the review is open: the open says why it would fail, and Start again shows what is left',
	async ({ I }) => {
		await I.haveTestWallet({
			ethBalance: '1',
			branchAboveCcr: 2,
			collateral: { branchId: 2, balance: '3', approved: '3' },
			balancerHolds: { branchId: 2, amount: '1.5' }
		});

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');
		I.click('Select Collateral', 'main');
		I.click('Rocket Pool ETH', { role: 'listbox' });
		I.fillField(DEPOSIT_FIELD, '1.4');
		I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);
		I.click(OPEN_BUTTON);
		I.waitForText(REVIEW_NOTE, LIVE_READS_SEC, DIALOG);

		// Someone else's flash loans leave the vault 1 rETH, less than the 1.4 quoted
		await I.haveChainState({ balancerHolds: { branchId: 2, amount: '1' } });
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
		I.see('Balancer, which lends it, holds 1.0000 RETH', 'main');
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);
	}
);

Scenario(
	"with the ETH branch in Safety Mode, Multiply says why a position can't open there",
	async ({ I }) => {
		await I.haveTestWallet({ ethBalance: '5', branchUnderCcr: 0 });

		I.amOnPage('/');
		I.waitForText('The ETH branch is in Safety Mode', LIVE_READS_SEC);
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');

		I.fillField(DEPOSIT_FIELD, '2');
		I.waitForText('Branch collateral ratio too low', LIVE_READS_SEC);
		I.see('A new loan has to bring it back to 150%', 'main');
		I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);

		// Less leverage doesn't change it: the branch owes far more than one position covers
		I.moveSlider('Leverage', '1.1');
		I.waitForFigure('Total Exposure', /2\.2000\s+ETH/, LIVE_READS_SEC);
		I.see('Branch collateral ratio too low', 'main');
		I.waitForButtonDisabled(OPEN_BUTTON);
		I.seeWalletNotAsked();
	}
);

Scenario(
	'a wstETH holder with no ETH for the gas deposit is told before anything is sent',
	async ({ I }) => {
		// Plenty of wstETH, approved, and 0.01 ETH: the open sends 0.0375 ETH
		await I.haveTestWallet({
			ethBalance: '0.01',
			branchAboveCcr: 1,
			collateral: { branchId: 1, balance: '5', approved: '5' }
		});

		I.amOnPage('/');
		I.click('Connect Wallet', 'header');
		I.chooseTestWalletInModal();
		I.click('Multiply', 'header');
		I.click('Select Collateral', 'main');
		I.click('Lido Staked ETH', { role: 'listbox' });
		I.seeCurrentPathEquals(`${PREFIX}/multiply/wsteth/`);

		I.fillField(DEPOSIT_FIELD, '2');
		I.waitForText('Not enough ETH', LIVE_READS_SEC);
		I.see('also takes a 0.0375 ETH gas deposit, which comes back when the loan closes', 'main');
		I.waitForFigure('Price Impact', /\d/, LIVE_READS_SEC);
		I.waitForButtonDisabled(OPEN_BUTTON);
		I.seeWalletNotAsked();
	}
);
