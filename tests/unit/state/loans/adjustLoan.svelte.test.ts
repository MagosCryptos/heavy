import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import { WAD, makeRethTrove, makeScope } from '../../../mocks/loanFixtures.js';

/**
 * The Update Loan tab's form (its page is tested through the DOM): what a
 * typed change sends, and when nothing is sent.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const wallet = vi.hoisted(() => ({
	isConnected: true,
	address: '0x1111111111111111111111111111111111111111',
	// What the wallet holds: BOLD, and each branch's collateral
	boldBalance: 0n as bigint | null,
	collateralBalance: () => 5n * 10n ** 18n
}));

vi.mock('#lib/state/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000, getRawPrice: () => 2000n * 10n ** 18n },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/state/loans/upfrontFee.svelte.js', () => ({
	valueOfPredictedUpfrontFee: () => ({ current: null })
}));

const { AdjustLoanForm } = await import('#lib/state/loans/adjustLoan.svelte.js');

const scope = $state(makeScope());

function create() {
	// What the page shows of the wallet: each field's refusal
	return showModel(
		() => new AdjustLoanForm(() => scope),
		(form) => [form.collateralError, form.debtError]
	);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	Object.assign(scope, makeScope());
	wallet.isConnected = true;
	wallet.boldBalance = 50_000n * WAD;
});

describe('AdjustLoanForm', () => {
	// The balance is the wallet state object's, which reads it again each
	// block (tests/unit/state/account/walletBalances.test.ts): BOLD that arrives from
	// elsewhere clears the refusal
	it('refuses a repayment of more BOLD than the wallet holds, and not one it covers', () => {
		const repaying = () => {
			const form = create();
			form.mode = 'remove';
			form.debtAmount = '1000';
			flushSync();
			return form;
		};

		wallet.boldBalance = 500n * WAD;
		expect(repaying().debtError).toBe('Insufficient BOLD balance');
		leaveModels();

		wallet.boldBalance = 5_000n * WAD;
		expect(repaying().debtError).toBe('');
	});

	it('sends the collateral typed as an increase when adding and a decrease when removing', async () => {
		Object.assign(scope, makeScope(makeRethTrove()));
		const form = create();
		await settle();

		form.collateralAmount = '1';
		flushSync();
		expect(form.request(ACCOUNT)).toMatchObject({
			recipeId: 'adjustTrove',
			branchId: 2,
			collateralChange: WAD,
			debtChange: 0n
		});

		form.mode = 'remove';
		form.debtAmount = '500';
		flushSync();
		expect(form.request(ACCOUNT)).toMatchObject({
			collateralChange: -WAD,
			debtChange: -500n * WAD
		});
	});

	it('sends nothing for a change that may not be sent', async () => {
		const form = create();
		await settle();
		form.collateralAmount = '1';
		flushSync();
		expect(form.request(ACCOUNT)).not.toBeNull();

		form.collateralAmount = 'abc';
		flushSync();
		expect(form.request(ACCOUNT)).toBeNull();

		form.collateralAmount = '1';
		scope.liveFigures = false;
		flushSync();
		expect(form.request(ACCOUNT)).toBeNull();

		scope.liveFigures = true;
		wallet.isConnected = false;
		scope.trove = null;
		flushSync();
		expect(form.request(ACCOUNT)).toBeNull();
	});

	it('says a repayment of more than the debt is one', async () => {
		const form = create();
		await settle();
		form.mode = 'remove';
		form.debtAmount = '10000.5';
		flushSync();

		expect(form.overRepayment).toBe(true);
		expect(form.isValid).toBe(false);

		form.debtAmount = '1000';
		flushSync();
		expect(form.overRepayment).toBe(false);
	});

	it('forgets what was typed once the change is confirmed, and keeps its direction', async () => {
		const form = create();
		await settle();
		form.mode = 'remove';
		form.collateralAmount = '1';
		form.debtAmount = '500';
		form.acknowledged = true;

		form.reset();

		expect([form.collateralAmount, form.debtAmount, form.acknowledged]).toEqual(['', '', false]);
		expect(form.mode).toBe('remove');
	});
});
