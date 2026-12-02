// What becomes of a transaction once it is sent, each as a function of its
// own: the wait for it to mine, what a replacement means, what to do with one
// sent in an earlier run, and how far the reads have to have come before the
// next one is sent. A Web3Transaction (web3Transaction.svelte.ts) is these in
// order.

import { getBlockNumber, type Config } from '@wagmi/core';
import type { Address, Hash, Hex, TransactionReceipt } from 'viem';
import { waitForTransactionReceipt } from 'viem/actions';
import { config } from './config.js';
import { minedAt } from './position.js';

/**
 * For an account whose wallet hands back the id of a request it will carry
 * out later, not a transaction's hash: a multisig's proposal, which its
 * owners still have to sign. The layer knows no such account by name; whoever
 * sends for one says how its requests are followed.
 */
export interface Deferral {
	/** The hash of the transaction that carries the request out, once there is one. `signal` ends the wait */
	resolve: (id: Hash, signal: AbortSignal) => Promise<Hash>;
	/**
	 * What a mined, successful receipt says of the request: null when the
	 * transaction carried it out. Otherwise what to say, and whether the
	 * request is `spent` (it ran and failed, so it is sent anew) or still stands
	 * (the transaction named was another one, so the request is resolved again)
	 */
	judge: (logs: TransactionReceipt['logs'], id: Hash) => { message: string; spent: boolean } | null;
}

// The errors of receipt waits that failed: the transaction may still be
// waiting to be mined
const receiptWaitFailures = new WeakSet<object>();

/** Whether `error` is the failure of `awaitMined`'s wait, so not a mined outcome */
export function isReceiptWaitFailure(error: unknown): boolean {
	return typeof error === 'object' && error !== null && receiptWaitFailures.has(error);
}

/** What viem reports through onReplaced when a pending transaction is replaced. */
interface Replacement {
	reason: string;
	hash: Hash;
}

/**
 * A transaction as the node it was sent through holds it: its sender and
 * nonce say which slot it waits in, so what took that slot can be found, and
 * the rest tells the same transaction at a higher price from another one
 */
export interface SentTransaction {
	hash: Hash;
	from: Address;
	nonce: number;
	to?: Address | null;
	input?: Hex;
	value?: bigint;
}

// The node a transaction was sent through is asked for it this often, this
// many times: it holds its own transaction at once, or a moment later
const SENT_LOOKUP_MS = 500;
const SENT_LOOKUPS = 4;

/**
 * The record of the transaction `hash`, asked of `lookUp` (the node it was
 * sent through), or null when that node does not hand it back. This is the
 * only place a record is made, and one is made only of what `lookUp` said of
 * this very hash: a nonce from anywhere else (a count of the account's
 * transactions, another transaction's) would point the wait at another
 * transaction's slot, which it would take for this one's replacement, and
 * what was replaced is sent again.
 *
 * `lookUp` answers null where there is nowhere to ask, and that is believed
 * at once. One that fails, or answers with another transaction, is asked
 * again a few times: a node may hold its own transaction a moment later.
 */
export async function findSent(
	hash: Hash,
	lookUp: (hash: Hash) => Promise<SentTransaction | null | undefined>
): Promise<SentTransaction | null> {
	for (let lookups = 1; ; lookups++) {
		let found: SentTransaction | null | undefined;
		try {
			found = await lookUp(hash);
			if (!found) return null;
		} catch {
			// Asked, and not answered
		}
		if (
			found &&
			found.hash.toLowerCase() === hash.toLowerCase() &&
			Number.isSafeInteger(found.nonce)
		) {
			const { from, nonce, to, input, value } = found;
			return { hash, from, nonce, to, input, value };
		}
		if (lookups === SENT_LOOKUPS) return null;
		await new Promise((resolve) => setTimeout(resolve, SENT_LOOKUP_MS));
	}
}

// viem gives a wait three minutes unless it is told otherwise, and a
// transaction can wait for longer than that: 0 is no limit
const WAIT_WITHOUT_LIMIT = 0;

/**
 * Wait for `hash` to mine, and say whether it was replaced on the way.
 *
 * The wait is viem's own, through the chain's client: it RESOLVES with the
 * receipt for a mined revert (wagmi's action of the same name throws for
 * one, with a reason it simulates, so a mined revert would look like a wait
 * that failed), and also when the transaction was REPLACED, handing back the
 * replacement's receipt. A wallet "cancel" is a 0-value self-transfer on the
 * same nonce, and it succeeds, so the receipt alone can't tell a
 * cancellation from the transaction having succeeded. onReplaced is the only
 * place that distinction is available.
 *
 * viem matches a replacement to a transaction it knows the sender and nonce
 * of. It learns them from the read node, which never returns a transaction
 * that was sent through another node and replaced before it arrived: the
 * wait would then go on for good. `sent`, the transaction's own record
 * (`findSent`), tells viem where to look all the same: in the nonce slot,
 * where the node has `eth_getTransactionBySenderAndNonce`, and in each block
 * from the one the wait began at.
 */
export async function awaitMined(wagmi: Config, hash: Hash, sent: SentTransaction | null = null) {
	// Assigned from a callback: a plain variable would be narrowed to null
	const seen: { replacement: Replacement | null } = { replacement: null };
	try {
		const receipt = await waitForTransactionReceipt(wagmi.getClient(), {
			hash,
			confirmations: 1,
			timeout: WAIT_WITHOUT_LIMIT,
			...(sent && {
				replacement: {
					from: sent.from,
					nonce: sent.nonce,
					to: sent.to,
					input: sent.input,
					value: sent.value
				}
			}),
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
 * Whether a replaced transaction still does the work: `follow` for the same
 * transaction re-sent with higher gas, `abandon` for a cancellation or a
 * different transaction
 */
export function judgeReplacement(
	replacement: Replacement
): { kind: 'follow'; hash: Hash } | { kind: 'abandon'; message: string } {
	if (replacement.reason === 'repriced') return { kind: 'follow', hash: replacement.hash };
	return {
		kind: 'abandon',
		message:
			replacement.reason === 'cancelled'
				? 'Transaction was cancelled from your wallet.'
				: 'Transaction was replaced by a different one from your wallet.'
	};
}

/**
 * What to do with a transaction that already has something behind it.
 *
 * It keeps what it was sent with, so a second run never has to guess. `hash`
 * always means a real, mined-or-pending transaction; `id` is a deferred
 * request (Deferral). Sending again while the first is still on its way would
 * spend twice once that one mines, so every case here is a decision about
 * whether what was sent can still do the work, made from what was sent and
 * the receipt of the transaction (null when the chain doesn't hold one yet):
 *
 * - `complete`: mined, and for a deferred request carried out
 * - `resolveAgain`: a mined transaction that did not carry the request out;
 *   the request is resolved again
 * - `rebuild`: it can never do the work (reverted, or the request ran and
 *   failed), so it is cleared and sent again
 * - `rewait`: not mined yet; the same transaction is waited for, never another sent
 * - `resolve`: a request never resolved to a transaction; resolved, never sent again
 * - `send`: nothing was ever sent
 */
export function reconcileSent(
	sent: { hash: Hash | null; id: Hash | null },
	receipt: Pick<TransactionReceipt, 'status' | 'logs'> | null,
	deferral: Deferral | undefined
): 'complete' | 'resolveAgain' | 'rebuild' | 'rewait' | 'resolve' | 'send' {
	if (sent.hash) {
		if (!receipt) return 'rewait';
		if (receipt.status === 'reverted') return 'rebuild';

		// Mined successfully. A transaction can mine successfully while the
		// request inside it failed, or while it is some other one the resolver
		// named, so a request counts only on its own judgement
		if (sent.id && deferral) {
			const problem = deferral.judge(receipt.logs, sent.id);
			if (problem) return problem.spent ? 'rebuild' : 'resolveAgain';
		}
		return 'complete';
	}

	if (sent.id) return 'resolve';
	return 'send';
}

// The highest block a transaction of the app's has been seen mined in. What
// is sent next (after an approval, typically) is simulated first by whoever
// sends it, and must see the state that one left behind
let minedBlock = 0n;

// A read RPC behind that block is waited on for up to a block's time, asked
// once a second, and the send fails after that, to be run again
const HEAD_POLL_MS = 1_000;

// Simulated on a node still behind, a transaction would miss what the last
// one did and revert for a reason the chain doesn't have. This is not a
// revert. Behind a load balancer the head check and the simulation can still
// reach different nodes
const READS_BEHIND_MESSAGE =
	"Your connection to the chain hasn't caught up with the block your last step was mined in. Retry in a moment.";

/**
 * A transaction of the app's was mined, as its receipt says where: what is
 * read from now on is read at that block or a later one (position.ts), and
 * nothing is sent before the reads have reached it
 */
export function noteMinedBlock(receipt: { blockNumber: bigint; blockHash: Hex }): void {
	if (receipt.blockNumber > minedBlock) minedBlock = receipt.blockNumber;
	minedAt({ number: receipt.blockNumber, hash: receipt.blockHash });
}

/** Resolves once the read RPC holds the latest block a transaction was mined in; rejects after a block's time */
export async function readsReachMinedBlock(wagmi: Config): Promise<void> {
	if (minedBlock === 0n) return;
	const deadline = Date.now() + config.blockTimeMs;
	for (;;) {
		const head = await getBlockNumber(wagmi, { cacheTime: 0 });
		if (head >= minedBlock) return;
		if (Date.now() >= deadline) throw new Error(READS_BEHIND_MESSAGE);
		await new Promise((resolve) => setTimeout(resolve, HEAD_POLL_MS));
	}
}
