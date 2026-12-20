// People put BOLD in a stability pool, or take it out, on Sepolia. A deposit
// needs no approval: the pool moves the BOLD itself. Each journey starts at
// the dashboard and moves only by clicking what the page shows; the wallet
// records what it is asked and never sends (see accounts.ts for who acts).

import { expect } from '@playwright/test';
import { decodeFunctionData, parseEther } from 'viem';
import { StabilityPool } from '../../../../src/lib/internals/abi/StabilityPool';
import { stabilityPool } from '../../../e2e/wallet';
import { amountIn } from '../../helpers/AppHelper';
import { DEPOSITOR, LIVE_READS_SEC, openPoolFromDashboard } from './accounts';

Feature('Earn: deposits and withdrawals');

const TABS = { role: 'tablist' };

type Tx = { to: string; data: `0x${string}`; value?: string };

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a first-time depositor asks to put in more BOLD than the wallet holds, then deposits 800 in the ETH pool',
	async ({ I }) => {
		await I.haveTestWallet({ bold: { balance: '1000' } });
		openPoolFromDashboard(I, 'ETH');

		I.fillField('Deposit Amount', '5000');
		I.waitForText('Insufficient BOLD balance', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled('Deposit BOLD');

		// What the deposit makes of the account's share, before the wallet is asked
		I.fillField('Deposit Amount', '800');
		I.waitForChange('Your Deposit', '0.00 BOLD', '800.00 BOLD');
		I.dontSee('Insufficient BOLD balance', 'main');
		I.see('Pool Share', { role: 'tabpanel' });
		I.seeWalletNotAsked();

		// The deposit itself, with nothing approved first
		I.waitForButtonEnabled('Deposit BOLD', LIVE_READS_SEC);
		I.click('Deposit BOLD', 'main');
		const [deposit] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(deposit!.to.toLowerCase()).toBe(stabilityPool(0));
		const { functionName, args } = decodeFunctionData({ abi: StabilityPool, data: deposit!.data });
		expect(functionName).toBe('provideToSP');
		expect(args).toEqual([parseEther('800'), false]);
	}
);

Scenario(
	'a depositor asks to take more than the rETH deposit, then takes part of it, leaving the rewards in',
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR });
		openPoolFromDashboard(I, 'RETH');
		I.click('Withdraw', TABS);
		I.waitForFigure('Your Deposit', /[1-9][\d,]*\.\d+\s+BOLD/, LIVE_READS_SEC);

		I.fillField('Withdraw Amount', '50000');
		I.waitForText('More than your deposit', LIVE_READS_SEC, 'main');
		I.waitForButtonDisabled('Withdraw BOLD');

		// Part of it, and the rewards stay in the pool
		I.fillField('Withdraw Amount', '400');
		I.dontSee('More than your deposit', 'main');
		I.seeCheckboxIsChecked('Also claim RETH rewards');
		I.click('Also claim RETH rewards', 'main');
		I.dontSeeCheckboxIsChecked('Also claim RETH rewards');
		I.seeWalletNotAsked();

		I.waitForButtonEnabled('Withdraw BOLD', LIVE_READS_SEC);
		I.click('Withdraw BOLD', 'main');
		const [withdrawal] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(withdrawal!.to.toLowerCase()).toBe(stabilityPool(2));
		const { functionName, args } = decodeFunctionData({
			abi: StabilityPool,
			data: withdrawal!.data
		});
		expect(functionName).toBe('withdrawFromSP');
		expect(args).toEqual([parseEther('400'), false]);
	}
);

Scenario(
	'a depositor leaves the ETH pool with the rewards unticked, and the full exit claims them anyway',
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR });
		openPoolFromDashboard(I, 'ETH');
		I.click('Withdraw', TABS);
		I.waitForFigure('Your Deposit', /[1-9][\d,]*\.\d+\s+BOLD/, LIVE_READS_SEC);

		// Rewards unticked on the way to taking out everything
		I.fillField('Withdraw Amount', '100');
		I.click('Also claim WETH rewards', 'main');
		I.dontSeeCheckboxIsChecked('Also claim WETH rewards');

		// All of it: a deposit left at 0 with its gains unclaimed would strand
		// them, so the claim ticks itself and can't be unticked
		I.click('Max', { role: 'tabpanel' });
		I.waitForText('Claim WETH rewards (required on full withdrawal)', LIVE_READS_SEC, 'main');
		I.seeCheckboxIsChecked('Claim WETH rewards (required on full withdrawal)');
		I.waitForChange('Your Deposit', /[1-9][\d,]*\.\d+\s+BOLD/, '0.00 BOLD');
		I.seeWalletNotAsked();

		I.waitForButtonEnabled('Withdraw BOLD', LIVE_READS_SEC);
		I.click('Withdraw BOLD', 'main');
		const [withdrawal] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(withdrawal!.to.toLowerCase()).toBe(stabilityPool(0));
		const { functionName, args } = decodeFunctionData({
			abi: StabilityPool,
			data: withdrawal!.data
		});
		expect(functionName).toBe('withdrawFromSP');
		expect(args![0]).toBeGreaterThan(parseEther('100'));
		expect(args![1]).toBe(true);
	}
);

Scenario(
	'a liquidation halves a wstETH deposit while its page is open: the page follows, and Max takes what is left',
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR });
		openPoolFromDashboard(I, 'WSTETH');
		I.click('Withdraw', TABS);
		I.waitForFigure('Your Deposit', /[1-9][\d,]*\.\d+\s+BOLD/, LIVE_READS_SEC);
		const before = amountIn(await I.grabFigure('Your Deposit'));

		// Someone's loan is liquidated against the pool: the deposits pay its
		// debt and gain its collateral. The page shows it within a block
		await I.haveChainState({ poolLiquidated: 1 });
		I.waitForFigureNear('Your Deposit', before / 2, { sec: LIVE_READS_SEC });
		I.waitForFigure('Earned Rewards', /0\.[1-9]\d*|[1-9][\d,]*\.\d+/, LIVE_READS_SEC);
		I.seeWalletNotAsked();

		// Max is what is left, all of it, with the collateral gained
		I.click('Max', { role: 'tabpanel' });
		I.waitForText('Claim WSTETH rewards (required on full withdrawal)', LIVE_READS_SEC, 'main');
		I.waitForButtonEnabled('Withdraw BOLD', LIVE_READS_SEC);
		I.click('Withdraw BOLD', 'main');
		const [withdrawal] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(withdrawal!.to.toLowerCase()).toBe(stabilityPool(1));
		const { functionName, args } = decodeFunctionData({
			abi: StabilityPool,
			data: withdrawal!.data
		});
		expect(functionName).toBe('withdrawFromSP');
		const taken = Number(args![0] as bigint) / 1e18;
		expect(Math.abs(taken - before / 2)).toBeLessThan(before * 0.01);
		expect(args![1]).toBe(true);
	}
);
