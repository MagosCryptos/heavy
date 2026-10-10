// Balance checks shared by the forms.
//
// Asking for more than the wallet holds reverts on-chain, and when an
// approval comes first the user has paid for it by the time the main step
// fails. The forms check here and say why, in the field, instead of
// disabling the button with no reason given.

import { formatEther } from 'viem';
import { ETH_GAS_COMPENSATION } from '#lib/transactions/constants.js';

/** The inline error for an amount above what the wallet holds */
export function insufficientBalanceMessage(symbol: string): string {
	return `Insufficient ${symbol} balance`;
}

/** The inline error for an amount above a position, such as a deposit or a stake */
export function exceedsPositionMessage(position: string): string {
	return `More than your ${position}`;
}

/** Why an open can't go ahead without ETH for the gas deposit */
export const GAS_DEPOSIT_MESSAGE = `Opening a loan also takes a ${formatEther(ETH_GAS_COMPENSATION)} ETH gas deposit, which comes back when the loan closes.`;

/**
 * Whether the amount is more than the balance. An unknown balance isn't
 * judged: a read that hasn't landed shouldn't block the form, and the
 * transaction's simulation still catches a shortfall.
 */
export function exceedsBalance(amount: bigint | null, balance: bigint | null): boolean {
	return amount !== null && balance !== null && amount > balance;
}
