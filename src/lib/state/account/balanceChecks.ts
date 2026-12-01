// Balance checks shared by the forms.
//
// Asking for more than the wallet holds reverts on-chain, and when an
// approval comes first the user has paid for it by the time the main step
// fails. The forms check here and say why, in the field, instead of
// disabling the button with no reason given.

import { formatEther, parseEther } from 'viem';
import { ETH_GAS_COMPENSATION } from '#lib/internals/protocol/rules.js';
import { isInvalidNumber, INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';

/** The inline error for an amount above what the wallet holds */
export function insufficientBalanceMessage(symbol: string): string {
	return `Insufficient ${symbol} balance`;
}

/** The inline error for an amount above a position, such as a deposit or a stake */
export function exceedsPositionMessage(position: string): string {
	return `More than your ${position}`;
}

/** The ETH gas deposit a loan holds, as the pages say it */
export const GAS_DEPOSIT_ETH = formatEther(ETH_GAS_COMPENSATION);

/** Why an open can't go ahead without ETH for the gas deposit */
export const GAS_DEPOSIT_MESSAGE = `Opening a loan also takes a ${GAS_DEPOSIT_ETH} ETH gas deposit, which comes back when the loan closes.`;

/**
 * Whether the amount is more than the balance. An unknown balance isn't
 * judged: a read that hasn't landed shouldn't block the form, and the
 * transaction's simulation still catches a shortfall.
 */
export function exceedsBalance(amount: bigint | null, balance: bigint | null): boolean {
	return amount !== null && balance !== null && amount > balance;
}

/** What Max leaves in the wallet on the ETH branch: the gas deposit, and 0.01 ETH for the transaction's gas */
export const ETH_MAX_RESERVE = ETH_GAS_COMPENSATION + parseEther('0.01');

/**
 * What the Max button puts in the collateral field of an open. On the ETH
 * branch the deposit is sent as native msg.value beside the gas deposit and
 * the transaction's own gas, so Max leaves that headroom or the open reverts
 * for lack of funds. An LST's token balance is all spendable, its gas deposit
 * being paid in ETH separately. Empty while the balance is unknown, which
 * hides Max.
 */
export function maxDepositInput(balance: bigint | null, nativeEth: boolean): string {
	if (balance === null) return '';
	if (nativeEth) return formatEther(balance > ETH_MAX_RESERVE ? balance - ETH_MAX_RESERVE : 0n);
	return formatEther(balance);
}

/**
 * Why the collateral typed into an open can't be spent, or '' when it can.
 * The open spends the collateral and a gas deposit in ETH: on the ETH branch
 * both come out of the one balance, while an LST open pulls the token and
 * sends the gas deposit separately. Short of either, an LST approval would
 * mine and the open would then revert.
 */
export function depositError(deposit: {
	/** What was typed */
	text: string;
	/** That, parsed; null when it isn't a number */
	amount: bigint | null;
	balance: bigint | null;
	nativeEth: boolean;
	symbol: string;
}): string {
	if (isInvalidNumber(deposit.text)) return INVALID_NUMBER_MESSAGE;
	if (exceedsBalance(deposit.amount, deposit.balance)) {
		return insufficientBalanceMessage(deposit.symbol);
	}
	const { amount } = deposit;
	if (deposit.nativeEth && amount !== null && amount > 0n) {
		if (exceedsBalance(amount + ETH_GAS_COMPENSATION, deposit.balance)) return GAS_DEPOSIT_MESSAGE;
	}
	return '';
}

/**
 * An LST open sends the gas deposit as ETH, which the wallet may not hold.
 * An ETH balance not yet read isn't judged.
 */
export function lacksGasDeposit(nativeEth: boolean, ethBalance: bigint | undefined): boolean {
	return !nativeEth && ethBalance !== undefined && ethBalance < ETH_GAS_COMPENSATION;
}
