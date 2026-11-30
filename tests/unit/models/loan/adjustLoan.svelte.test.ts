import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { WAD, makeScope } from '../../../mocks/loanFixtures.js';

/**
 * The Update Loan tab's form (its page is tested through the DOM): what a
 * typed change sends, and when nothing is sent.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const wallet = vi.hoisted(() => ({
	isConnected: true,
	address: '0x1111111111111111111111111111111111111111'
}));

vi.mock('#lib/stores/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000, getRawPrice: () => 2000n * 10n ** 18n },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/internals/web3/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
	readBoldBalance: vi.fn(async () => 50_000n * 10n ** 18n),
	readCollateralBalance: vi.fn(async () => 5n * 10n ** 18n)
}));
vi.mock('#lib/models/loan/upfrontFee.svelte.js', () => ({
	predictedUpfrontFee: () => ({ current: null })
}));

const { AdjustLoanForm } = await import('#lib/models/loan/adjustLoan.svelte.js');
const { readBoldBalance } = await import('#lib/internals/web3/index.js');
const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');

const scope = $state(makeScope());
let destroy: (() => void) | undefined;

function create() {
	let form!: InstanceType<typeof AdjustLoanForm>;
	destroy = $effect.root(() => {
		form = new AdjustLoanForm(() => scope);
		// What the page shows of the wallet: each field's refusal
		$effect(() => void [form.collateralError, form.debtError]);
	});
	flushSync();
	return form;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	Object.assign(scope, makeScope());
	wallet.isConnected = true;
});

afterEach(() => {
	destroy?.();
	destroy = undefined;
	vi.useRealTimers();
	vi.mocked(readBoldBalance).mockResolvedValue(50_000n * WAD);
});

describe('AdjustLoanForm', () => {
	// BOLD sent to the wallet from elsewhere used to leave the refusal standing
	// until the page was left
	it('reads the wallet again each block, so BOLD that arrives clears a refusal', async () => {
		vi.useFakeTimers();
		vi.mocked(readBoldBalance).mockResolvedValue(500n * WAD);
		const form = create();
		form.mode = 'remove';
		form.debtAmount = '1000';
		flushSync();
		await vi.advanceTimersByTimeAsync(0);
		expect(form.debtError).toBe('Insufficient BOLD balance');

		vi.mocked(readBoldBalance).mockResolvedValue(5_000n * WAD);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
		expect(form.debtError).toBe('Insufficient BOLD balance');
		await vi.advanceTimersByTimeAsync(1);
		expect(form.debtError).toBe('');
	});

	it('sends the collateral typed as an increase when adding and a decrease when removing', async () => {
		const form = create();
		await settle();

		form.collateralAmount = '1';
		flushSync();
		expect(form.request(ACCOUNT)).toMatchObject({
			flowId: 'adjustTrove',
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
