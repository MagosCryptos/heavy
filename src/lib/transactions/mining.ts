// Waiting for a step's transaction to mine, and reading what became of it.

import { waitForTransactionReceipt } from '@wagmi/core';
import { wagmiConfig } from '#lib/internals/web3/index.js';

// The errors of receipt waits that failed: the transaction may still be
// waiting to be mined
const receiptWaitFailures = new WeakSet<object>();

/** Whether `error` is the failure of `awaitMined`'s wait, so not a mined outcome */
export function isReceiptWaitFailure(error: unknown): boolean {
	return typeof error === 'object' && error !== null && receiptWaitFailures.has(error);
}

/** What viem reports through onReplaced when a pending transaction is replaced. */
interface TxReplacement {
	reason: string;
	hash: `0x${string}`;
}

/**
 * Wait for `hash` to mine, and say whether it was replaced on the way.
 *
 * viem RESOLVES with the receipt for a mined revert (it only rejects on
 * timeout or a replacement it can't follow), and also when the transaction
 * was REPLACED, handing back the replacement's receipt. A wallet "cancel" is
 * a 0-value self-transfer on the same nonce, and it succeeds, so the receipt
 * alone can't tell a cancellation from the step having succeeded.
 * onReplaced is the only place that distinction is available.
 */
export async function awaitMined(hash: `0x${string}`) {
	// Assigned from a callback: a plain variable would be narrowed to null
	const seen: { replacement: TxReplacement | null } = { replacement: null };
	try {
		const receipt = await waitForTransactionReceipt(wagmiConfig, {
			hash,
			confirmations: 1,
			onReplaced: (r) => {
				seen.replacement = { reason: r.reason, hash: r.transaction.hash };
			}
		});
		return { receipt, replacement: seen.replacement };
	} catch (error) {
		if (typeof error === 'object' && error !== null) receiptWaitFailures.add(error);
		throw error;
	}
}

/**
 * Whether a replaced transaction still does the step's work: `follow` for the
 * same transaction re-sent with higher gas, `abandon` for a cancellation or a
 * different transaction
 */
export function judgeReplacement(
	replacement: TxReplacement
): { kind: 'follow'; hash: `0x${string}` } | { kind: 'abandon'; message: string } {
	if (replacement.reason === 'repriced') return { kind: 'follow', hash: replacement.hash };
	return {
		kind: 'abandon',
		message:
			replacement.reason === 'cancelled'
				? 'Transaction was cancelled from your wallet.'
				: 'Transaction was replaced by a different one from your wallet.'
	};
}
