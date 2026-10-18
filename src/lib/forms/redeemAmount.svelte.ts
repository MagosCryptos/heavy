// The BOLD amount typed into a redemption form, and the balance it is checked
// against. The standard and the shutdown redemption pages each kept a copy.
// Create it while the form initialises, as an AsyncValue is.

import { formatEther } from 'viem';
import { wallet } from '#lib/stores/index.js';
import { readBoldBalance } from '#lib/web3/index.js';
import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
import { parseDecimal, isInvalidNumber, INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';
import { insufficientBalanceMessage } from '#lib/validation/balance.js';

export class RedeemAmount {
	/** What the user typed */
	text = $state('');
	/** That, parsed exactly; 0 when it isn't a number (the field shows why, and nothing accepts 0) */
	readonly amount = $derived(parseDecimal(this.text) ?? 0n);
	/** The wallet's BOLD balance, which gates the redemption and feeds Max; null until it is read */
	readonly balance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);
	/** What Max fills in; empty, which hides Max, until the balance is known */
	readonly max = $derived(this.balance.current !== null ? formatEther(this.balance.current) : '');

	/**
	 * Whether the wallet holds less than `sent`, the amount that would be
	 * redeemed. A wallet that isn't connected, or a balance not yet read,
	 * isn't judged.
	 */
	isShort(sent: bigint): boolean {
		return wallet.isConnected && this.balance.current !== null && sent > this.balance.current;
	}

	/** What the field says: the text isn't a number, or the wallet holds less than `sent` */
	error(sent: bigint): string {
		if (isInvalidNumber(this.text)) return INVALID_NUMBER_MESSAGE;
		return this.isShort(sent) ? insufficientBalanceMessage('BOLD') : '';
	}

	/** After a redemption was confirmed: the amount is spent, and so is part of the balance */
	reset() {
		this.text = '';
		this.balance.refresh();
	}
}
