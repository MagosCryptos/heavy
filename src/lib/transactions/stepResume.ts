// What to do with a step that already has a transaction behind it.
//
// A step keeps its hashes once submitted, so a retry never has to guess.
// `txHash` always means a real, mined-or-pending transaction; `safeTxHash` is
// a Safe proposal (a Safe returns it from execute()), which the Safe
// Transaction Service resolves to the transaction that executed it. Sending
// the step again while its first transaction is still on its way would spend
// twice once that one mines, so every case here is a decision about whether
// the old transaction can still do the step's work.

import type { Address } from '#lib/types/index.js';
import {
	findSafeExecution,
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/web3/safeExecution.js';
import type { TxStep } from './types.js';

type Hash = `0x${string}`;

export interface StoredHashes {
	txHash?: Hash | undefined;
	safeTxHash?: Hash | undefined;
}

/** What chain says about the stored transaction; null when it can't be found (yet) */
export interface StoredReceipt {
	status: 'success' | 'reverted';
	logs: Parameters<typeof findSafeExecution>[0];
}

export type ResumeDecision =
	/** Mined, and for a Safe step executed by the Safe: the step is done */
	| { kind: 'complete' }
	/** A mined transaction that is not the Safe executing this proposal: resolve the proposal again */
	| { kind: 'resolveAgain'; safeTxHash: Hash }
	/** It can never do the step's work (reverted, or the Safe's call failed): clear it and send the step again */
	| { kind: 'rebuild' }
	/** Not mined yet: wait for the same transaction, never send another */
	| { kind: 'rewait'; txHash: Hash }
	/** A proposal that was never resolved to a transaction: resolve it, never propose again */
	| { kind: 'resolveProposal'; safeTxHash: Hash }
	/** Nothing was ever sent for this step */
	| { kind: 'submit' };

/**
 * Decide from a step's stored hashes and the receipt of its stored
 * transaction. `safe` is the Safe the flow acts for, if it does.
 */
export function reconcileStoredHash(
	stored: StoredHashes,
	receipt: StoredReceipt | null,
	safe: Address | undefined
): ResumeDecision {
	if (stored.txHash) {
		if (!receipt) return { kind: 'rewait', txHash: stored.txHash };
		if (receipt.status === 'reverted') return { kind: 'rebuild' };

		// Mined successfully. A Safe can mine successfully while the call
		// inside it failed, or while the transaction is some other one the
		// service named, so a Safe step counts only on its own execution event.
		if (stored.safeTxHash && safe) {
			const execution = findSafeExecution(receipt.logs, safe, stored.safeTxHash);
			if (execution === 'missing') return { kind: 'resolveAgain', safeTxHash: stored.safeTxHash };
			if (execution === 'failure') return { kind: 'rebuild' };
		}
		return { kind: 'complete' };
	}

	if (stored.safeTxHash) return { kind: 'resolveProposal', safeTxHash: stored.safeTxHash };
	return { kind: 'submit' };
}

/**
 * Whether a mined successful receipt really is the Safe executing the
 * proposal. When it isn't: the message to show, and what the step must forget
 * so a retry doesn't repeat the mistake (a failed call used the proposal up,
 * so a retry builds a new one; for a missing execution the proposal stays, to
 * be resolved again and never proposed twice).
 */
export function judgeSafeExecution(
	logs: StoredReceipt['logs'],
	safe: Address,
	proposal: Hash
): { message: string; forget: Partial<TxStep> } | null {
	const execution = findSafeExecution(logs, safe, proposal);
	if (execution === 'failure') {
		return {
			message: SAFE_EXECUTION_FAILED_MESSAGE,
			forget: { txHash: undefined, safeTxHash: undefined }
		};
	}
	if (execution === 'missing') {
		return { message: SAFE_EXECUTION_MISSING_MESSAGE, forget: { txHash: undefined } };
	}
	return null;
}
