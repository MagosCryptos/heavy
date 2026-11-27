// Opening an ETH loan, as a fresh key that the chain is told holds 100 ETH:
// the open is simulated against mainnet before the wallet is asked, and the
// wallet is asked for exactly the zapper's raw-ETH open.

import { decodeFunctionData, numberToHex, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { LeverageWETHZapper } from '../../src/lib/internals/abi/LeverageWETHZapper';
import {
	test,
	expect,
	env,
	installTestWallet,
	connect,
	overrideState,
	sent,
	branchAboveCcr
} from './fixtures';

const WAD = 10n ** 18n;
const GAS_DEPOSIT = 375n * 10n ** 14n; // 0.0375 ETH
const ZAPPER = env.PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER!.toLowerCase();

test('opens an ETH loan through the WETH zapper, with the collateral as value', async ({
	watched: page,
	context
}) => {
	const owner = privateKeyToAccount(generatePrivateKey());
	// The ETH branch clear of Safety Mode, which would refuse this open
	await overrideState(context, {
		[owner.address]: { balance: numberToHex(100n * WAD) as Hex },
		...branchAboveCcr(0)
	});
	await installTestWallet(context, owner.address);
	await page.goto('borrow/eth/');
	await connect(page);

	const [collateral, borrow, rate] = await page.locator('input[inputmode="decimal"]').all();
	await collateral!.fill('10');
	await borrow!.fill('2500');
	await rate!.fill('5');
	const submit = page.getByRole('button', { name: 'Open Borrow Position' });
	await expect(submit).toBeEnabled();
	await submit.click();

	await expect.poll(async () => (await sent(page)).length).toBe(1);
	const [tx] = await sent(page);
	expect(tx!.to.toLowerCase()).toBe(ZAPPER);
	expect(BigInt((tx as unknown as { value: Hex }).value)).toBe(10n * WAD + GAS_DEPOSIT);
	const { functionName, args } = decodeFunctionData({ abi: LeverageWETHZapper, data: tx!.data });
	expect(functionName).toBe('openTroveWithRawETH');
	expect(args![0]).toMatchObject({
		owner: owner.address,
		collAmount: 0n,
		boldAmount: 2500n * WAD,
		annualInterestRate: 5n * 10n ** 16n
	});
});

// SvelteKit reuses the page when only the collateral changes, which kept the
// previous branch's form on screen
test('starts the borrow form over when the collateral changes', async ({ watched: page }) => {
	await page.goto('borrow/eth/');
	const collateral = page.locator('input[inputmode="decimal"]').first();
	await collateral.fill('10');
	await expect(collateral).toHaveValue('10');

	await page.locator('.collateral-selector .trigger').click();
	await page.getByRole('option', { name: /wstETH/ }).click();

	await expect(page).toHaveURL(/borrow\/wsteth\/$/);
	await expect(page.locator('input[inputmode="decimal"]').first()).toHaveValue('');
	await expect(page.locator('.collateral-selector .trigger .info .symbol')).toHaveText('wstETH');
});
