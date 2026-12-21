import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import type { Address, BranchId, Delegate } from '#lib/types/index.js';
import { INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';
import { GAS_DEPOSIT_MESSAGE } from '#lib/state/account/balanceChecks.js';

/**
 * What the borrow and multiply forms share (backlog N45): the collateral
 * typed in and what the wallet allows of it, and the interest rate chosen.
 * Their pages are tested through the DOM; these pin the rules themselves.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const DELEGATE = '0x2222222222222222222222222222222222222222' as Address;
const E18 = 10n ** 18n;

// What the wallet holds of each branch's collateral; a branch left out is not read yet
const held = vi.hoisted(() => ({ collateral: {} as Record<number, bigint> }));
const wallet = vi.hoisted(() => ({
	address: undefined as string | undefined,
	ethBalance: undefined as bigint | undefined,
	collateralBalance: (branchId: number) => held.collateral[branchId] ?? null
}));

// The picked delegate's figures, as the chain has them now
const readDelegate = vi.hoisted(() => vi.fn());

vi.mock('#lib/state/index.js', () => ({ wallet, delegates: { readDelegate } }));

const { CollateralDeposit, RateChoice } = await import('#lib/state/loans/openLoan.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('CollateralDeposit', () => {
	// The branch and symbol are read through getters, as a page reads its route
	const form = $state({ branchId: 0 as BranchId, symbol: 'ETH' });

	function create() {
		return showModel(
			() =>
				new CollateralDeposit({
					branchId: () => form.branchId,
					symbol: () => form.symbol
				}),
			(deposit) => deposit.max
		);
	}

	const type = (deposit: { amount: string }, text: string) => {
		deposit.amount = text;
		flushSync();
	};

	beforeEach(() => {
		vi.clearAllMocks();
		form.branchId = 0;
		form.symbol = 'ETH';
		wallet.address = ACCOUNT;
		wallet.ethBalance = undefined;
		held.collateral = { 0: 100n * E18, 1: 100n * E18, 2: 100n * E18 };
	});

	describe('what was typed', () => {
		it('starts empty', () => {
			const deposit = create();

			expect(deposit.amount).toBe('');
			expect(deposit.wei).toBe(null);
			expect(deposit.number).toBe(0);
		});

		it('is read exactly, with either decimal separator', () => {
			const deposit = create();

			type(deposit, '1.5');
			expect(deposit.wei).toBe(15n * 10n ** 17n);
			expect(deposit.number).toBe(1.5);

			type(deposit, '2,25');
			expect(deposit.wei).toBe(225n * 10n ** 16n);
		});

		it('is nothing, and an error, when it is not a number', () => {
			const deposit = create();

			type(deposit, '1.x');
			expect(deposit.wei).toBe(null);
			expect(deposit.number).toBe(0);
			expect(deposit.error).toBe(INVALID_NUMBER_MESSAGE);
		});
	});

	describe('the wallet balance', () => {
		it("is the wallet's, of the branch's collateral", () => {
			held.collateral = { 0: 100n * E18, 1: 7n * E18 };
			form.branchId = 1;
			const deposit = create();

			expect(deposit.balance).toBe(7n * E18);
		});

		// A balance of one branch shown against another's deposit would pass
		// a deposit the wallet can't cover
		it("is the new branch's when the branch changes, and none while that is not read", () => {
			held.collateral = { 0: 100n * E18 };
			const deposit = create();
			expect(deposit.balance).toBe(100n * E18);

			form.branchId = 1;
			flushSync();

			expect(deposit.balance).toBe(null);
		});
	});

	describe('Max', () => {
		it('is empty until the balance is known', () => {
			held.collateral = {};
			const deposit = create();

			expect(deposit.max).toBe('');
		});

		it('leaves the gas deposit and some for gas on the ETH branch', async () => {
			const deposit = create();
			await settle();

			expect(deposit.max).toBe('99.9525');
		});

		it('is the whole token balance on an LST branch', async () => {
			form.branchId = 1;
			const deposit = create();
			await settle();

			expect(deposit.max).toBe('100');
		});
	});

	describe('the error', () => {
		it('is empty for a deposit the wallet covers', async () => {
			const deposit = create();
			await settle();
			type(deposit, '5');

			expect(deposit.error).toBe('');
		});

		it('names the collateral when the wallet holds less', async () => {
			form.branchId = 1;
			form.symbol = 'wstETH';
			const deposit = create();
			await settle();
			type(deposit, '100.5');

			expect(deposit.error).toBe('Insufficient wstETH balance');
		});

		it('asks the ETH branch for room for the gas deposit', async () => {
			const deposit = create();
			await settle();
			type(deposit, '100');

			expect(deposit.error).toBe(GAS_DEPOSIT_MESSAGE);
		});

		it('leaves the gas deposit of an LST branch to the wallet’s ETH', async () => {
			form.branchId = 1;
			const deposit = create();
			await settle();
			type(deposit, '100');

			expect(deposit.error).toBe('');
		});

		it('does not judge before the balance is read', () => {
			held.collateral = {};
			const deposit = create();
			type(deposit, '1000000');

			expect(deposit.error).toBe('');
		});
	});

	describe('lacking the gas deposit', () => {
		it('is true for an LST open when the wallet holds less than 0.0375 ETH', () => {
			form.branchId = 1;
			wallet.ethBalance = 10n ** 16n;
			const deposit = create();

			expect(deposit.lacksGasDeposit).toBe(true);
		});

		it('is false when it holds that, or when it has not been read', () => {
			form.branchId = 1;
			wallet.ethBalance = 375n * 10n ** 14n;
			expect(create().lacksGasDeposit).toBe(false);
			leaveModels();

			wallet.ethBalance = undefined;
			expect(create().lacksGasDeposit).toBe(false);
		});

		it('is not asked of the ETH branch, whose deposit is judged on the same balance', () => {
			wallet.ethBalance = 0n;
			const deposit = create();

			expect(deposit.lacksGasDeposit).toBe(false);
		});
	});

	describe('after the open', () => {
		it('clears the amount', async () => {
			const deposit = create();
			await settle();
			type(deposit, '5');

			deposit.reset();

			expect(deposit.amount).toBe('');
		});
	});
});

describe('RateChoice', () => {
	const PERCENT = 10n ** 16n;

	function create() {
		return showModel(
			() => new RateChoice(() => 1),
			(rate) => rate.fraction
		);
	}

	const delegateAt = (interestRate: bigint): Delegate => ({
		id: `1:${DELEGATE}`,
		address: DELEGATE,
		name: 'Steady',
		interestRate,
		fee: 0.001,
		boldAmount: 0n,
		constraints: {
			minInterestRate: PERCENT,
			maxInterestRate: 15n * PERCENT,
			minInterestRateChangePeriod: 3600n
		}
	});

	const switchTo = (rate: InstanceType<typeof RateChoice>, mode: 'manual' | 'delegate') => {
		rate.mode = mode;
		flushSync();
	};

	beforeEach(() => {
		readDelegate.mockReset().mockReturnValue(new Promise(() => {}));
	});

	const set = (rate: InstanceType<typeof RateChoice>, text: string) => {
		rate.text = text;
		flushSync();
	};

	it('starts at 5.5%, typed', () => {
		const rate = create();

		expect(rate.text).toBe('5.5');
		expect(rate.mode).toBe('manual');
		expect(rate.fraction).toBe(55n * 10n ** 15n);
		expect(rate.isValid).toBe(true);
		expect(rate.error).toBe('');
		expect(rate.batchManager).toBe(null);
	});

	it('reads a typed rate exactly, with either decimal separator', () => {
		const rate = create();

		set(rate, '7,25');
		expect(rate.fraction).toBe(725n * 10n ** 14n);
	});

	it('is nothing, and an error, when the text is not a number', () => {
		const rate = create();
		set(rate, '5.x');

		expect(rate.fraction).toBe(null);
		expect(rate.isValid).toBe(false);
		expect(rate.error).toBe(INVALID_NUMBER_MESSAGE);
	});

	// A percent is 16 decimals of the 1e18 fraction: more can't be sent
	it('says so when the rate has more decimals than the protocol keeps', () => {
		const rate = create();
		set(rate, '5.12345678901234567');

		expect(rate.fraction).toBe(null);
		expect(rate.error).toBe(INVALID_NUMBER_MESSAGE);

		set(rate, '5.1234567890123456');
		expect(rate.error).toBe('');
		expect(rate.fraction).toBe(51234567890123456n);
	});

	it.each([
		['0', false],
		['0.4', false],
		['0.5', true],
		['250', true],
		['250.1', false]
	])('takes a typed rate of %s: %s', (text, valid) => {
		const rate = create();
		set(rate, text);

		expect(rate.isValid).toBe(valid);
	});

	describe('delegating', () => {
		it('needs a delegate, whatever the typed rate is', () => {
			const rate = create();
			switchTo(rate, 'delegate');
			expect(rate.isValid).toBe(false);
			expect(rate.batchManager).toBe(null);
			// Nobody's rate yet: not the typed one
			expect(rate.fraction).toBe(null);

			rate.pickDelegate(delegateAt(5n * PERCENT));
			flushSync();
			expect(rate.isValid).toBe(true);
			expect(rate.batchManager).toBe(DELEGATE);
		});

		// The pick wrote the delegate's rate into the typed text, which the form
		// showed as the delegate's: typing another rate after it, to look at
		// that one's risk, put it under the delegate's name, and the loan opened
		// at the delegate's own
		it('is at the delegate’s own rate, whatever is typed before the pick or after it', () => {
			const rate = create();
			set(rate, '7');
			switchTo(rate, 'delegate');
			rate.pickDelegate(delegateAt(5n * PERCENT));
			flushSync();
			expect(rate.fraction).toBe(5n * PERCENT);

			switchTo(rate, 'manual');
			// What was typed still stands
			expect(rate.fraction).toBe(7n * PERCENT);
			set(rate, '10');
			expect(rate.fraction).toBe(10n * PERCENT);

			switchTo(rate, 'delegate');
			expect(rate.fraction).toBe(5n * PERCENT);
			expect(rate.batchManager).toBe(DELEGATE);
		});

		// The loan takes the batch's rate as it is when the open lands
		it('follows the delegate’s rate when its manager moves it while the page is open', async () => {
			readDelegate.mockResolvedValue(delegateAt(6n * PERCENT));
			const rate = create();
			switchTo(rate, 'delegate');
			rate.pickDelegate(delegateAt(5n * PERCENT));
			flushSync();
			// As it was picked, until it has been read again
			expect(rate.fraction).toBe(5n * PERCENT);

			await vi.waitFor(() => expect(rate.fraction).toBe(6n * PERCENT));
			expect(readDelegate).toHaveBeenCalledWith(1, DELEGATE);
		});

		it('stays as picked when the batch can’t be read', async () => {
			readDelegate.mockResolvedValue(null);
			const rate = create();
			switchTo(rate, 'delegate');
			rate.pickDelegate(delegateAt(5n * PERCENT));
			flushSync();
			await vi.waitFor(() => expect(readDelegate).toHaveBeenCalled());
			await settle();

			expect(rate.fraction).toBe(5n * PERCENT);
			expect(rate.batchManager).toBe(DELEGATE);
		});

		it('does not judge the typed rate, which is not the one used', () => {
			const rate = create();
			set(rate, '5.x');
			switchTo(rate, 'delegate');
			rate.pickDelegate(delegateAt(5n * PERCENT));
			flushSync();

			expect(rate.isValid).toBe(true);
			expect(rate.error).toBe('');
		});

		it('does not join the batch of a delegate picked before going back to a typed rate', () => {
			const rate = create();
			switchTo(rate, 'delegate');
			rate.pickDelegate(delegateAt(5n * PERCENT));
			switchTo(rate, 'manual');

			expect(rate.batchManager).toBe(null);
			expect(rate.isValid).toBe(true);
		});
	});
});
