import { describe, it, expect } from 'vitest';
import {
	exceedsBalance,
	insufficientBalanceMessage,
	exceedsPositionMessage,
	GAS_DEPOSIT_MESSAGE
} from '#lib/validation/balance.js';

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
