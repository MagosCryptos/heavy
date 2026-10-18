// Waiting for a step's transaction to mine, and reading what became of it.

import { waitForTransactionReceipt } from '@wagmi/core';
import { wagmiConfig } from '#lib/web3/index.js';

/** What viem reports through onReplaced when a pending transaction is replaced. */
export interface TxReplacement {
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
	const receipt = await waitForTransactionReceipt(wagmiConfig, {
		hash,
		confirmations: 1,
		onReplaced: (r) => {
			seen.replacement = { reason: r.reason, hash: r.transaction.hash };
		}
	});
	return { receipt, replacement: seen.replacement };
}

export type ReplacementVerdict =
	/** The same transaction re-sent with higher gas: it still does the step's work */
	| { kind: 'follow'; hash: `0x${string}` }
	/** A cancellation, or a different transaction: it did NOT do the step's work */
	| { kind: 'abandon'; message: string };

export function judgeReplacement(replacement: TxReplacement): ReplacementVerdict {
	if (replacement.reason === 'repriced') return { kind: 'follow', hash: replacement.hash };
	return {
		kind: 'abandon',
		message:
			replacement.reason === 'cancelled'
				? 'Transaction was cancelled from your wallet.'
				: 'Transaction was replaced by a different one from your wallet.'
	};
}
