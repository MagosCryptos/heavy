// People who hold a liquid staking token, wstETH or rETH, borrow against it.
// Unlike ETH, the token reaches the loan through an allowance: the zapper that
// opens it may spend exactly the deposit, so a first loan asks the wallet to
// approve that before the open. Each journey starts at the dashboard, takes
// the token's row, and moves only by clicking what the page shows. The wallet
// records what it is asked and never sends, so a journey ends where the
// wallet is asked: an approval that never mines leaves the open waiting.

import { expect } from '@playwright/test';
import { locate } from 'codeceptjs';
import { decodeFunctionData, erc20Abi } from 'viem';
import { LeverageLSTZapper } from '../../../../src/lib/internals/abi/LeverageLSTZapper';
import { env } from '../../../e2e/wallet';

Feature('Loans: borrowing against staked ETH');

const WAD = 10n ** 18n;
// The zapper takes the gas compensation in ETH, whatever the collateral
const GAS_DEPOSIT = 375n * 10n ** 14n; // 0.0375 ETH
// Under /ipfs/bafytest the whole journey stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';

const DEPOSIT_FIELD = 'Deposit Collateral';
const RATE_FIELD = 'Interest Rate';
const OPEN_BUTTON = 'Open Borrow Position';
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

const TOKENS = [
	{ branchId: 1, name: 'Lido Staked ETH', symbol: 'WSTETH', path: 'wsteth' },
	{ branchId: 2, name: 'Rocket Pool ETH', symbol: 'RETH', path: 'reth' }
] as const;

type Tx = { to: string; data: `0x${string}`; value?: string };

After(({ I }) => I.seeNoPageErrors());

for (const token of TOKENS) {
	const row = locate('tr').withText(token.name);
	const tokenAddress = env[`PUBLIC_COLL_${token.branchId}_CONTRACT_COLL_TOKEN`]!.toLowerCase();
	const zapper = env[`PUBLIC_COLL_${token.branchId}_CONTRACT_LEVERAGE_ZAPPER`]!.toLowerCase();
	const insufficient = `Insufficient ${token.symbol} balance`;

	Scenario(
		`a ${token.symbol} holder sizes a loan, connects last, and is asked to approve exactly the deposit`,
		async ({ I }) => {
			// 2 of the token, none of it approved yet. The branch is kept clear of
			// Safety Mode, which would refuse the open: this journey is about the form
			await I.haveTestWallet({
				ethBalance: '1',
				branchAboveCcr: token.branchId,
				collateral: { branchId: token.branchId, balance: '2' }
			});

			// From the dashboard's Borrow table to the token's form
			I.amOnPage('/');
			I.waitForRowText(token.name, '83.3%');
			I.click('Borrow', row);
			I.waitForText(DEPOSIT_FIELD, LIVE_READS_SEC, 'main');
			I.seeCurrentPathEquals(`${PREFIX}/borrow/${token.path}/`);
			I.see('Borrow BOLD');

			// Sizing a loan with no wallet: the summary answers, and the form offers
			// to connect where its submit button would be
			I.fillField(DEPOSIT_FIELD, '3');
			I.click('2,000', 'main');
			I.waitForFigure('Loan to Value (LTV)', /\d/, LIVE_READS_SEC);
			I.see('Low liquidation risk');
			I.dontSee(OPEN_BUTTON);

			// Connecting last, from the form: the wallet holds 2, not the 3 typed
			I.click('Connect Wallet', 'main');
			I.chooseTestWalletInModal();
			I.waitForText(insufficient, LIVE_READS_SEC);
			I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);
			I.click('Max', 'main');
			I.dontSee(insufficient);
			I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);

			// Two steps, the approval first: the wallet is asked to let the zapper
			// spend exactly the 2 deposited, and the open waits behind it
			I.click(OPEN_BUTTON);
			I.waitForText(`Approve ${token.symbol}`, LIVE_READS_SEC);
			I.see('Open Position');
			const [approval] = (await I.waitForSentTransactions(1)) as Tx[];
			expect(approval!.to.toLowerCase()).toBe(tokenAddress);
			const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: approval!.data });
			expect(functionName).toBe('approve');
			expect(String(args![0]).toLowerCase()).toBe(zapper);
			expect(args![1]).toBe(2n * WAD);
		}
	);

	Scenario(
		`a ${token.symbol} holder who approved before opens, says no once in the wallet, then goes ahead`,
		async ({ I }) => {
			// 6 of the token, of which the zapper may already spend 5: the deposit
			// below, which keeps 5,000 BOLD near half its value (on 3, the form holds
			// the loan back as too close to liquidation). The wallet refuses the first
			// transaction it is asked for
			const owner = await I.haveTestWallet({
				ethBalance: '1',
				branchAboveCcr: token.branchId,
				collateral: { branchId: token.branchId, balance: '6', approved: '5' },
				refuseTransactions: 1
			});

			// Connecting first, from the top bar, then to the token's form
			I.amOnPage('/');
			I.click('Connect Wallet', 'header');
			I.chooseTestWalletInModal();
			I.waitForRowText(token.name, '83.3%');
			I.click('Borrow', row);
			I.waitForText(DEPOSIT_FIELD, LIVE_READS_SEC, 'main');
			I.seeCurrentPathEquals(`${PREFIX}/borrow/${token.path}/`);

			I.fillField(DEPOSIT_FIELD, '5');
			I.click('5,000', 'main');
			I.fillField(RATE_FIELD, '7');
			I.waitForButtonEnabled(OPEN_BUTTON, LIVE_READS_SEC);

			// The allowance covers the deposit, so there is nothing to approve: the
			// open is the one step, and the wallet says no to it
			I.click(OPEN_BUTTON);
			const [refused] = (await I.waitForRefusedTransactions(1)) as Tx[];
			I.waitForText('Rejected in your wallet', LIVE_READS_SEC);
			I.dontSee(`Approve ${token.symbol}`);
			expect(refused!.to.toLowerCase()).toBe(zapper);

			// Retrying asks again, for the open with what was typed
			I.click('Retry');
			I.waitForText('Waiting for confirmation', LIVE_READS_SEC);
			const [open] = (await I.waitForSentTransactions(1)) as Tx[];
			expect(open!.to.toLowerCase()).toBe(zapper);
			expect(BigInt(open!.value!)).toBe(GAS_DEPOSIT);
			const { functionName, args } = decodeFunctionData({
				abi: LeverageLSTZapper,
				data: open!.data
			});
			expect(functionName).toBe('openTroveWithRawETH');
			expect(args![0]).toMatchObject({
				owner,
				collAmount: 5n * WAD,
				boldAmount: 5000n * WAD,
				annualInterestRate: 7n * 10n ** 16n
			});
		}
	);

	Scenario(
		`with the ${token.symbol} branch in Safety Mode, the form says why a loan can't open there`,
		async ({ I }) => {
			// The branch far under its critical ratio: its ActivePool owes 1e30 BOLD.
			// The wallet holds and has approved plenty, so only the branch is in the way.
			// The ETH branch is held above its own, or an ETH branch in Safety Mode
			// (mainnet's was, on 2026-11-27) makes the banner name two branches
			await I.haveTestWallet({
				ethBalance: '1',
				branchUnderCcr: token.branchId,
				branchAboveCcr: 0,
				collateral: { branchId: token.branchId, balance: '5', approved: '5' }
			});

			// The dashboard already says so
			I.amOnPage('/');
			I.waitForText(`The ${token.symbol} branch is in Safety Mode`, LIVE_READS_SEC);
			I.click('Connect Wallet', 'header');
			I.chooseTestWalletInModal();
			I.waitForRowText(token.name, '83.3%');
			I.click('Borrow', row);
			I.waitForText(DEPOSIT_FIELD, LIVE_READS_SEC, 'main');
			I.seeCurrentPathEquals(`${PREFIX}/borrow/${token.path}/`);

			// A loan the wallet can afford, refused for the branch's sake, with the reason
			I.fillField(DEPOSIT_FIELD, '3');
			I.click('2,000', 'main');
			I.waitForText('Branch collateral ratio too low', LIVE_READS_SEC);
			I.see('A new loan has to bring it back to 160%');
			I.waitForButtonDisabled(OPEN_BUTTON, LIVE_READS_SEC);

			// More collateral doesn't change it: the branch owes far more than one loan covers
			I.fillField(DEPOSIT_FIELD, '5');
			I.see('Branch collateral ratio too low');
			I.waitForButtonDisabled(OPEN_BUTTON);
			I.seeWalletNotAsked();
		}
	);
}
