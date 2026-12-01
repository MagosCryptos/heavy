import { describe, it, expect } from 'vitest';
import { INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';
import {
	exceedsBalance,
	insufficientBalanceMessage,
	exceedsPositionMessage,
	maxDepositInput,
	depositError,
	lacksGasDeposit,
	ETH_MAX_RESERVE,
	GAS_DEPOSIT_MESSAGE
} from '#lib/state/models/account/balanceChecks.js';

describe('exceedsBalance', () => {
	it('flags an amount above the balance, and not one equal to it', () => {
		expect(exceedsBalance(101n, 100n)).toBe(true);
		expect(exceedsBalance(100n, 100n)).toBe(false);
	});

	// A read that hasn't landed shouldn't block the form; the transaction's
	// simulation still catches a shortfall
	it('does not judge an unknown balance or an unparsed amount', () => {
		expect(exceedsBalance(101n, null)).toBe(false);
		expect(exceedsBalance(null, 100n)).toBe(false);
	});
});

describe('balance messages', () => {
	it('name the token, the position and the gas deposit', () => {
		expect(insufficientBalanceMessage('BOLD')).toBe('Insufficient BOLD balance');
		expect(exceedsPositionMessage('deposit')).toBe('More than your deposit');
		expect(GAS_DEPOSIT_MESSAGE).toBe(
			'Opening a loan also takes a 0.0375 ETH gas deposit, which comes back when the loan closes.'
		);
	});
});

const E18 = 10n ** 18n;
const GAS_DEPOSIT = 375n * 10n ** 14n; // 0.0375 ETH

describe('maxDepositInput', () => {
	it('is empty until the balance is known, which hides Max', () => {
		expect(maxDepositInput(null, true)).toBe('');
		expect(maxDepositInput(null, false)).toBe('');
	});

	it('is the whole token balance on an LST branch', () => {
		expect(maxDepositInput(100n * E18, false)).toBe('100');
	});

	it('leaves the gas deposit and 0.01 ETH for gas on the ETH branch', () => {
		expect(ETH_MAX_RESERVE).toBe(GAS_DEPOSIT + 10n ** 16n);
		expect(maxDepositInput(100n * E18, true)).toBe('99.9525');
	});

	it('is nothing, not a negative, when the balance is under the reserve', () => {
		expect(maxDepositInput(ETH_MAX_RESERVE, true)).toBe('0');
		expect(maxDepositInput(ETH_MAX_RESERVE - 1n, true)).toBe('0');
		expect(maxDepositInput(0n, true)).toBe('0');
		expect(maxDepositInput(ETH_MAX_RESERVE + E18, true)).toBe('1');
	});
});

describe('depositError', () => {
	const base = { text: '5', amount: 5n * E18, balance: 100n * E18, nativeEth: true, symbol: 'ETH' };

	it('is empty for a deposit the wallet can cover', () => {
		expect(depositError(base)).toBe('');
		expect(depositError({ ...base, nativeEth: false })).toBe('');
	});

	it('is empty for nothing typed', () => {
		expect(depositError({ ...base, text: '', amount: null })).toBe('');
	});

	it('names text that is not a number', () => {
		expect(depositError({ ...base, text: '5.x', amount: null })).toBe(INVALID_NUMBER_MESSAGE);
	});

	it('names the token when the deposit is more than the wallet holds', () => {
		const over = { ...base, text: '100.5', amount: 1005n * 10n ** 17n };
		expect(depositError(over)).toBe('Insufficient ETH balance');
		expect(depositError({ ...over, nativeEth: false, symbol: 'wstETH' })).toBe(
			'Insufficient wstETH balance'
		);
	});

	// 100 ETH in the wallet, 100 ETH asked: nothing left for the gas deposit
	it('asks the ETH branch for room for the gas deposit too', () => {
		expect(depositError({ ...base, text: '100', amount: 100n * E18 })).toBe(GAS_DEPOSIT_MESSAGE);
		const justFits = 100n * E18 - GAS_DEPOSIT;
		expect(depositError({ ...base, text: '99.9625', amount: justFits })).toBe('');
		expect(depositError({ ...base, text: '99.9625', amount: justFits + 1n })).toBe(
			GAS_DEPOSIT_MESSAGE
		);
	});

	it('leaves an LST deposit to its own token balance', () => {
		expect(depositError({ ...base, nativeEth: false, text: '100', amount: 100n * E18 })).toBe('');
	});

	it('does not judge a balance that has not been read', () => {
		expect(depositError({ ...base, balance: null })).toBe('');
	});

	it('does not charge the gas deposit to a deposit of nothing', () => {
		expect(depositError({ ...base, text: '0', amount: 0n, balance: 1n })).toBe('');
	});
});

describe('lacksGasDeposit', () => {
	it('is true when an LST open has less than the gas deposit in ETH', () => {
		expect(lacksGasDeposit(false, GAS_DEPOSIT - 1n)).toBe(true);
		expect(lacksGasDeposit(false, 0n)).toBe(true);
	});

	it('is false with exactly the gas deposit', () => {
		expect(lacksGasDeposit(false, GAS_DEPOSIT)).toBe(false);
	});

	it('is false on the ETH branch, where the deposit judges the same balance', () => {
		expect(lacksGasDeposit(true, 0n)).toBe(false);
	});

	it('does not judge an ETH balance that has not been read', () => {
		expect(lacksGasDeposit(false, undefined)).toBe(false);
	});
});
