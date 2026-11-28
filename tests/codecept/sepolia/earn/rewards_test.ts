// Depositors take what their deposit earned, on Sepolia: the BOLD yield,
// folded into the deposit (compound) or paid out with the collateral gained
// (claim), and collateral left stashed in a pool after a full exit. Each
// journey starts at the dashboard and moves only by clicking what the page
// shows; the wallet records what it is asked and never sends (see
// accounts.ts for who acts).

import { expect } from '@playwright/test';
import { decodeFunctionData } from 'viem';
import { StabilityPool } from '../../../../src/lib/internals/abi/StabilityPool';
import { stabilityPool } from '../../../e2e/wallet';
import { DEPOSITOR, LIVE_READS_SEC, openPoolFromDashboard } from './accounts';

Feature('Earn: rewards');

const TABS = { role: 'tablist' };
const DIALOG = { role: 'dialog' };
// A figure that is there and more than nothing ("0.0123", "<0.01", "12.5")
const SOME = /0\.\d*[1-9]|<0\.0*1|[1-9][\d,]*(\.\d+)?/;

type Tx = { to: string; data: `0x${string}`; value?: string };

After(({ I }) => I.seeNoPageErrors());

Scenario(
	'a wstETH depositor compounds the yield, says no in the wallet, and Retry asks again',
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR, refuseTransactions: 1 });
		openPoolFromDashboard(I, 'WSTETH');
		I.click('Compound', TABS);
		I.waitForFigure('Available to Compound', SOME, LIVE_READS_SEC);
		I.waitForButtonEnabled('Compound Rewards', LIVE_READS_SEC);
		I.click('Compound Rewards', 'main');

		const [refused] = (await I.waitForRefusedTransactions(1, LIVE_READS_SEC)) as Tx[];
		I.waitForText('Rejected in your wallet', LIVE_READS_SEC, DIALOG);
		I.seeWalletNotAsked();

		// The same compound, asked again
		I.click('Retry', DIALOG);
		const [compound] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(compound!.data).toBe(refused!.data);
		expect(compound!.to.toLowerCase()).toBe(stabilityPool(1));
		const { functionName, args } = decodeFunctionData({ abi: StabilityPool, data: compound!.data });
		// Nothing taken out, nothing claimed: the yield joins the deposit
		expect(functionName).toBe('withdrawFromSP');
		expect(args).toEqual([0n, false]);
	}
);

Scenario(
	"an ETH depositor opens the Claim tab while the pools can't be read, asks again once they can, and claims",
	async ({ I }) => {
		await I.haveTestWallet({ address: DEPOSITOR, poolReadsFail: true });
		openPoolFromDashboard(I, 'ETH');
		I.click('Claim', TABS);

		// Not a zero: the page says it couldn't read the deposits, and offers nothing to claim
		I.waitForText('Couldn’t load your stability pool deposits', LIVE_READS_SEC, 'main');
		I.see('—', { role: 'tabpanel' });
		I.dontSee('0.0000', { role: 'tabpanel' });
		I.waitForButtonDisabled('Claim Rewards');

		// The reads come back, and the person asks again
		await I.haveChainState({ poolReadsFail: false });
		I.click('Retry', 'main');
		I.waitForFigure('Available to Claim', SOME, LIVE_READS_SEC);
		I.dontSee('Couldn’t load your stability pool deposits', 'main');
		I.seeWalletNotAsked();

		I.waitForButtonEnabled('Claim Rewards', LIVE_READS_SEC);
		I.click('Claim Rewards', 'main');
		const [claim] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(claim!.to.toLowerCase()).toBe(stabilityPool(0));
		const { functionName, args } = decodeFunctionData({ abi: StabilityPool, data: claim!.data });
		// Nothing taken out, everything gained paid out
		expect(functionName).toBe('withdrawFromSP');
		expect(args).toEqual([0n, true]);
	}
);

Scenario(
	'someone who left the ETH pool with collateral stashed there claims it, through the call that pays a past depositor',
	async ({ I }) => {
		// The deposit is gone, 0.05 WETH of what it gained stays in the pool
		await I.haveTestWallet({
			address: DEPOSITOR,
			collateralStashed: { branchId: 0, amount: '0.05' }
		});
		openPoolFromDashboard(I, 'ETH');
		I.click('Claim', TABS);
		I.waitForFigure('Available to Claim', /0\.05/, LIVE_READS_SEC);
		I.see('0.0000 BOLD', 'main');
		I.seeWalletNotAsked();

		// withdrawFromSP needs a deposit, and would revert: claimAllCollGains doesn't
		I.waitForButtonEnabled('Claim Rewards', LIVE_READS_SEC);
		I.click('Claim Rewards', 'main');
		const [claim] = (await I.waitForSentTransactions(1, LIVE_READS_SEC)) as Tx[];
		expect(claim!.to.toLowerCase()).toBe(stabilityPool(0));
		const { functionName } = decodeFunctionData({ abi: StabilityPool, data: claim!.data });
		expect(functionName).toBe('claimAllCollGains');
	}
);
