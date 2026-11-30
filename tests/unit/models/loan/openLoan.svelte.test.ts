import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import type { Address, BranchId } from '#lib/types/index.js';
import { INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';
import { invalidate } from '#lib/query/invalidation.js';
import { GAS_DEPOSIT_MESSAGE } from '#lib/models/account/balanceChecks.js';

/**
 * What the borrow and multiply forms share (backlog N45): the collateral
 * typed in and what the wallet allows of it, and the interest rate chosen.
 * Their pages are tested through the DOM; these pin the rules themselves.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const DELEGATE = '0x2222222222222222222222222222222222222222' as Address;
const E18 = 10n ** 18n;

const wallet = vi.hoisted(() => ({
	address: undefined as string | undefined,
	ethBalance: undefined as bigint | undefined
}));
const readBalance = vi.hoisted(() => vi.fn());

vi.mock('#lib/stores/index.js', () => ({ wallet }));
vi.mock('#lib/internals/web3/index.js', () => ({ readCollateralBalance: readBalance }));

const { CollateralDeposit, RateChoice } = await import('#lib/models/loan/openLoan.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let destroy: (() => void) | undefined;
afterEach(() => {
	destroy?.();
	destroy = undefined;
});

describe('CollateralDeposit', () => {
	// The branch and symbol are read through getters, as a page reads its route
	const form = $state({ branchId: 0 as BranchId, symbol: 'ETH' });

	function create() {
		let deposit!: InstanceType<typeof CollateralDeposit>;
		destroy = $effect.root(() => {
			deposit = new CollateralDeposit({
				branchId: () => form.branchId,
				symbol: () => form.symbol
			});
			$effect(() => void deposit.max);
		});
		flushSync();
		return deposit;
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
		readBalance.mockResolvedValue(100n * E18);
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
		it('is read for the account on the branch', async () => {
			form.branchId = 1;
			const deposit = create();
			await settle();

			expect(readBalance).toHaveBeenCalledWith(1, ACCOUNT);
			expect(deposit.balance.current).toBe(100n * E18);
		});

		it('is not read without an account', async () => {
			wallet.address = undefined;
			const deposit = create();
			await settle();

			expect(readBalance).not.toHaveBeenCalled();
			expect(deposit.balance.current).toBe(null);
		});

		// A balance of one branch shown against another's deposit would pass
		// a deposit the wallet can't cover
		it('is read again for another branch, and not shown against it meanwhile', async () => {
			const deposit = create();
			await settle();
			expect(deposit.balance.current).toBe(100n * E18);

			readBalance.mockReturnValue(new Promise(() => {}));
			form.branchId = 1;
			flushSync();
			await settle();

			expect(readBalance).toHaveBeenLastCalledWith(1, ACCOUNT);
			expect(deposit.balance.current).toBe(null);
		});
	});

	describe('Max', () => {
		it('is empty until the balance is known', () => {
			readBalance.mockReturnValue(new Promise(() => {}));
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
			readBalance.mockReturnValue(new Promise(() => {}));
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
			destroy?.();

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

		it('reads the balance again when a transaction changes the balances', async () => {
			const deposit = create();
			await settle();
			expect(readBalance).toHaveBeenCalledTimes(1);

			readBalance.mockResolvedValue(95n * E18);
			await invalidate(['balances']);
			flushSync();
			await settle();

			expect(readBalance).toHaveBeenCalledTimes(2);
			expect(deposit.balance.current).toBe(95n * E18);
		});

		it('leaves the balance when another kind of data changes', async () => {
			create();
			await settle();

			await invalidate(['loans', 'branches', 'earn']);
			flushSync();
			await settle();

			expect(readBalance).toHaveBeenCalledTimes(1);
		});
	});
});

describe('RateChoice', () => {
	function create() {
		let rate!: InstanceType<typeof RateChoice>;
		destroy = $effect.root(() => {
			rate = new RateChoice();
		});
		flushSync();
		return rate;
	}

	const set = (rate: InstanceType<typeof RateChoice>, text: string) => {
		rate.text = text;
		flushSync();
	};

	it('starts at 5.5%, typed', () => {
		const rate = create();

		expect(rate.text).toBe('5.5');
		expect(rate.mode).toBe('manual');
		expect(rate.fraction).toBe(55n * 10n ** 15n);
		expect(rate.percent).toBe(5.5);
		expect(rate.isValid).toBe(true);
		expect(rate.error).toBe('');
		expect(rate.batchManager).toBe(null);
	});

	it('reads a typed rate exactly, with either decimal separator', () => {
		const rate = create();

		set(rate, '7,25');
		expect(rate.fraction).toBe(725n * 10n ** 14n);
		expect(rate.percent).toBe(7.25);
	});

	it('is nothing, and an error, when the text is not a number', () => {
		const rate = create();
		set(rate, '5.x');

		expect(rate.fraction).toBe(null);
		expect(rate.percent).toBe(null);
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
			rate.mode = 'delegate';
			flushSync();
			expect(rate.isValid).toBe(false);
			expect(rate.batchManager).toBe(null);

			rate.delegate = DELEGATE;
			flushSync();
			expect(rate.isValid).toBe(true);
			expect(rate.batchManager).toBe(DELEGATE);
		});

		it('does not judge the typed rate, which is not the one used', () => {
			const rate = create();
			set(rate, '5.x');
			rate.mode = 'delegate';
			rate.delegate = DELEGATE;
			flushSync();

			expect(rate.isValid).toBe(true);
			expect(rate.error).toBe('');
		});

		it('does not join the batch of a delegate picked before going back to a typed rate', () => {
			const rate = create();
			rate.mode = 'delegate';
			rate.delegate = DELEGATE;
			flushSync();
			rate.mode = 'manual';
			flushSync();

			expect(rate.batchManager).toBe(null);
			expect(rate.isValid).toBe(true);
		});
	});
});
