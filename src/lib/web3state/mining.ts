// What becomes of a transaction once it is sent, each as a function of its
// own: the wait for it to mine, what a replacement means, what to do with one
// sent in an earlier run, and how far the reads have to have come before the
// next one is sent. A Web3Transaction (web3Transaction.svelte.ts) is these in
// order.

import {
	viemWaitForTransactionReceipt,
	wagmiGetBlockNumber,
	type Address,
	type Hash,
	type Hex,
	type ReplacementReason,
	type TransactionReceipt
} from './sharedPackages.js';
import { blockTimeOf, wagmiConfig } from './config.js';
import { chainId, minedAt, minedFloor } from './position.js';
import { Web3TransactionError } from './web3TransactionError.js';

/**
 * For an account whose wallet hands back the id of a request it will carry
 * out later, not a transaction's hash: a multisig's proposal, which its
 * owners still have to sign. The layer knows no such account by name; whoever
 * sends for one says how its requests are followed.
 */
export interface Deferral {
	/**
	 * The hash of the transaction that carries the request out, once there is
	 * one: `id` itself, where the wallet carried it out at once and answered with
	 * that transaction's hash. `signal` ends the wait
	 */
	resolve: (id: Hash, signal: AbortSignal) => Promise<Hash>;
	/**
	 * What a mined, successful receipt says of the request: null when the
	 * transaction carried it out. Otherwise what to say, and whether the
	 * request is `spent` (it ran and failed, so it is sent anew) or still stands
	 * (the transaction named was another one, so the request is resolved again)
	 */
	judge: (logs: TransactionReceipt['logs'], id: Hash) => { message: string; spent: boolean } | null;
}

/** What viem reports through onReplaced when a pending transaction is replaced. */
interface Replacement {
	// viem's words for what took a transaction's place
	reason: ReplacementReason;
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
 * The wait is viem's own, through the client of the chain it was sent on
 * (`chain`, wherever the app has turned since): it RESOLVES with the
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
 *
 * Rejects when a request of the wait's fails, which says nothing of the
 * transaction: it is `unconfirmed`, and may be mined still.
 */
export async function awaitMined(chain: number, hash: Hash, sent: SentTransaction | null = null) {
	// Assigned from a callback: a plain variable would be narrowed to null
	const seen: { replacement: Replacement | null } = { replacement: null };
	try {
		const receipt = await viemWaitForTransactionReceipt(
			wagmiConfig().getClient({ chainId: chain }),
			{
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
			}
		);
		return { receipt, replacement: seen.replacement };
	} catch (cause) {
		throw new Web3TransactionError('unconfirmed', { cause });
	}
}

/**
 * Whether a replaced transaction still does the work: `follow` for the same
 * transaction re-sent with higher gas, `abandon` for a cancellation or a
 * different transaction
 */
export function judgeReplacement(
	replacement: Replacement
):
	| { kind: 'follow'; hash: Hash }
	| { kind: 'abandon'; reason: Exclude<ReplacementReason, 'repriced'> } {
	if (replacement.reason === 'repriced') return { kind: 'follow', hash: replacement.hash };
	return { kind: 'abandon', reason: replacement.reason };
}

/**
 * Whether the request `id` is the transaction `hash` itself, as a wallet that
 * carries one out at once can answer with. It goes where that transaction
 * goes: nothing else will carry it out
 */
export function isTransactionItself(id: Hash | null, hash: Hash): boolean {
	return id?.toLowerCase() === hash.toLowerCase();
}

/**
 * What the receipt of a mined transaction says of what was sent: null when it
 * did the work. Otherwise why it did not, and whether the request it was to
 * carry out still `stands`, to be resolved again: sent anew, it could be
 * carried out twice.
 *
 * One that reverted carried nothing out, so a request stands, unless it is
 * that transaction itself. One that mined successfully may have failed inside,
 * or be some other one the resolver named, so only the request's own
 * judgement says whether it was carried out
 */
export function judgeMined(
	sent: { hash: Hash; id: Hash | null },
	receipt: Pick<TransactionReceipt, 'status' | 'logs'>,
	deferral: Deferral | undefined
): { error: Error; stands: boolean } | null {
	const { hash, id } = sent;
	if (receipt.status === 'reverted') {
		const stands = deferral !== undefined && id !== null && !isTransactionItself(id, hash);
		return { error: new Web3TransactionError('reverted'), stands };
	}
	const problem = id !== null && deferral ? deferral.judge(receipt.logs, id) : null;
	return problem && { error: new Error(problem.message), stands: !problem.spent };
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
 * - `resolveAgain`: mined, and the request it was to carry out still stands
 *   (`judgeMined`): it is resolved again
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
		const problem = judgeMined({ hash: sent.hash, id: sent.id }, receipt, deferral);
		if (!problem) return 'complete';
		return problem.stands ? 'resolveAgain' : 'rebuild';
	}

	if (sent.id) return 'resolve';
	return 'send';
}

// What is sent next (after an approval, typically) is simulated first by
// whoever sends it, and must see the state the last transaction left behind.
// A read RPC behind the block that one was mined in (position.ts keeps it,
// by chain) is waited on for up to a block's time, asked
// once a second, and the send fails after that, to be run again
const HEAD_POLL_MS = 1_000;

/**
 * A transaction of the app's was mined on `chain`, as its receipt says where:
 * what is read of that chain from now on is read at that block or a later one
 * (position.ts), and nothing is sent on it before the reads have reached it
 */
export function noteMinedBlock(
	chain: number,
	receipt: { blockNumber: bigint; blockHash: Hex }
): void {
	minedAt(chain, { number: receipt.blockNumber, hash: receipt.blockHash });
}

/**
 * Resolves once the read RPC holds the latest block a transaction was mined
 * in; rejects after a block's time (`readsBehind`). Simulated on a node still
 * behind, a transaction would miss what the last one did and revert for a
 * reason the chain doesn't have. Behind a load balancer this check and the
 * simulation can still reach different nodes
 */
export async function readsReachMinedBlock(): Promise<void> {
	const chain = chainId();
	const mined = minedFloor(chain);
	if (!mined) return;
	const deadline = Date.now() + blockTimeOf(chain);
	for (;;) {
		const head = await wagmiGetBlockNumber(wagmiConfig(), { chainId: chain, cacheTime: 0 });
		if (head >= mined.number) return;
		if (Date.now() >= deadline) throw new Web3TransactionError('readsBehind');
		await new Promise((resolve) => setTimeout(resolve, HEAD_POLL_MS));
	}
}
