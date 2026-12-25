// A transaction the app sends, seen through to its end. What a Web3Value does
// for a read this does for a write: it is made from the function that sends
// it, holds where it stands (`status`, `hash`, `error`), and ties the write
// back to the reads itself, so whoever sends one calls nothing else of the
// layer: a send sees the chain as it is now (`chainMoved`), is not made before
// the reads have reached the block the last one was mined in, and once it is
// mined every value shown is read again (`invalidate`), with the kinds of data
// it changed.
//
// It is one transaction. Several in a row (an approval, then the action), a
// summary to confirm first, and what a failure is said as, are whoever runs
// them's.

import { clientGetTransactionReceipt } from './clientActions.js';
import type { Hash, ReplacementReason, TransactionReceipt } from './sharedPackages.js';
import { chainMoved } from './calls.js';
import { clientOf } from './config.js';
import { invalidate, type Tag } from './invalidation.js';
import {
	awaitMined,
	findSent,
	isTransactionItself,
	judgeMined,
	judgeReplacement,
	noteMinedBlock,
	readsReachMinedBlock,
	reconcileSent,
	type Deferral,
	type SentTransaction
} from './mining.js';
import { noteMinedTransaction } from './nonces.js';
import { chainId } from './position.js';
import { writeContractOn, type WalletAnswer, type WriteContract } from './write.js';
import { Web3TransactionError } from './web3TransactionError.js';

interface Web3TransactionOptions {
	/**
	 * Asks the wallet, through the function it is handed (`WriteContract`: the
	 * transaction's own, on its chain), and returns what that hands back: the
	 * transaction's hash, or with `deferral` the id of a request. It
	 * sends and does not wait. Called once for each transaction that has to be
	 * sent: never again while one it sent can still land
	 */
	send: (writeContract: WriteContract) => Promise<WalletAnswer>;
	/**
	 * The kinds of data it changes (what a value names as `invalidatedBy`),
	 * read again once it is mined; an empty list for one that changes nothing
	 * a value names (an approval). Every value that names no tag is read again
	 * after it either way
	 */
	invalidates: readonly Tag[];
	/**
	 * The transaction of `hash` as the node it was sent through holds it (the
	 * wallet's own); null when there is no such node to ask, and a rejection
	 * when it holds none, which has it asked again a few times. The read config's
	 * node may never hear of a transaction that was sent through another and
	 * then sped up or cancelled, and the wait for it would go on for good:
	 * with the transaction's own sender and nonce, what took its place is
	 * found. Asked once the wallet answered, and never for a request
	 * (`deferral`), which another account's transaction carries out
	 */
	lookUpSent?: (hash: Hash) => Promise<SentTransaction | null | undefined>;
	/** How a request is followed, for an account whose wallet hands back one in place of a hash */
	deferral?: Deferral;
}

// How the wait for a transaction ended: the receipt of what was mined (its
// own, or its replacement's), and whether a cancellation or another
// transaction took its place
interface Landed {
	receipt: TransactionReceipt;
	abandoned: Exclude<ReplacementReason, 'repriced'> | null;
}

/**
 *     const approval = new Web3Transaction({
 *       send: (writeContract) => writeContract({ ...approve }),
 *       invalidates: []
 *     });
 *     await approval.run();
 *
 * `run()` resolves 'done' once the transaction is mined and did its work, and
 * rejects with what went wrong, which `error` then holds. Run again after a
 * failure, it picks up what was sent: a transaction still on its way is
 * waited for, never sent twice.
 */
export class Web3Transaction {
	/**
	 * 'pending' while the wallet is asked, 'confirming' from the moment it
	 * answered until the transaction is mined
	 */
	status = $state<'idle' | 'pending' | 'confirming' | 'success' | 'error'>('idle');
	/** The transaction, once there is one: followed through a repricing, cleared when it can no longer do the work */
	hash = $state<Hash | null>(null);
	/** The request the wallet handed back in place of a hash (`deferral`), until it is spent */
	id = $state<Hash | null>(null);
	/** What the latest run failed with, as it was thrown */
	error = $state.raw<unknown>(null);
	/** It failed or was stopped with a transaction sent that may still be mined */
	unmined = $state(false);
	/** Settles once the reads that followed its mining have: for whoever must see the new figures */
	refreshed: Promise<void> = Promise.resolve();

	readonly #options: Web3TransactionOptions;
	// The chain it is sent on: the one the app reads as the wallet is asked.
	// Whatever is asked, and noted, of it afterwards is of that chain, wherever
	// the app has turned meanwhile
	#chain = chainId();
	// Which run is the current one: an earlier one touches nothing more
	#runs = 0;
	// Ends the current run's wait for a request to be resolved; null once it
	// is stopped with no other after it, so while the wallet is asked and no
	// run waits for its answer
	#abort: AbortController | null = null;
	// The wallet's answer to the ask in progress, for whichever run waits for
	// it: asked again while its prompt is open, it would send a second
	// transaction for the same work
	#asking: Promise<void> | null = null;
	// The hashes of the receipts the reads have followed
	#followed = new Set<Hash>();
	// The transaction sent, as the node it was sent through said it is
	#sent: SentTransaction | null = null;
	// The wait in progress for the transaction held to be mined, for whichever runs wait for it
	#landing: { hash: Hash; ended: Promise<Landed> } | null = null;

	constructor(options: Web3TransactionOptions) {
		this.#options = options;
	}

	/**
	 * See the transaction through. 'stopped' when this run was stopped or
	 * replaced by another: it then touched nothing after the await it was
	 * stopped at, whatever that await ended with.
	 */
	async run(): Promise<'done' | 'stopped'> {
		this.stop();
		const run = this.#runs;
		const abort = new AbortController();
		this.#abort = abort;
		const stopped = () => run !== this.#runs;

		this.error = null;
		this.unmined = false;
		// With something sent, it is on its way from here on, not yet to begin
		if (this.status === 'error') this.status = this.hash || this.id ? 'confirming' : 'idle';

		try {
			return await this.#see(stopped, abort.signal);
		} catch (error) {
			if (stopped()) return 'stopped';
			this.error = error;
			this.status = 'error';
			// A request not yet carried out is kept by whoever holds it
			const lost = error instanceof Web3TransactionError && error.reason === 'unconfirmed';
			this.unmined = !this.#options.deferral && lost;
			throw error;
		}
	}

	/**
	 * The wallet has been asked and has not answered: its prompt is open,
	 * whether or not a run still waits for the answer. Run now, the transaction
	 * waits for it and asks nothing
	 */
	get asking(): boolean {
		return this.#asking !== null;
	}

	/**
	 * Stop following it: the run in progress touches nothing more. The
	 * transaction itself can't be recalled, and one that is mined later still
	 * has its reads follow. With `error`, it has failed with it, and counts as
	 * `unmined` when it was sent, until it is mined: having done its work, it
	 * is a success after all.
	 */
	stop(error?: unknown): void {
		this.#runs++;
		this.#abort?.abort();
		this.#abort = null;
		if (error === undefined) return;
		this.error = error;
		this.status = 'error';
		this.unmined = !this.#options.deferral && this.hash !== null;
	}

	async #see(stopped: () => boolean, signal: AbortSignal): Promise<'done' | 'stopped'> {
		const { deferral } = this.#options;

		// What an earlier run sent, if anything
		let receipt: TransactionReceipt | null = null;
		if (this.hash) {
			const sent = { hash: this.hash };
			receipt = await clientGetTransactionReceipt(clientOf(this.#chain), sent).catch(() => null);
			if (stopped()) return 'stopped';
			// Mined while nothing waited for it (its wait failed): the reads
			// follow it now, unless a wait had them follow it already
			if (receipt) this.#minedOnce(receipt);
		}
		switch (reconcileSent({ hash: this.hash, id: this.id }, receipt, deferral)) {
			case 'complete':
				this.status = 'success';
				return 'done';
			case 'resolveAgain':
				this.hash = null;
				this.status = 'confirming';
				break;
			case 'rebuild':
				this.hash = null;
				this.id = null;
				break;
			case 'rewait':
			case 'resolve':
				this.status = 'confirming';
				break;
			case 'send':
				break;
		}

		if (this.hash === null && this.id === null) {
			this.status = 'pending';
			// With the wallet still asked by an earlier run, its answer is all
			// there is to wait for. Were anything else waited for first, it could
			// come meanwhile, and the wallet be asked a second time
			if (!this.asking) {
				await readsReachMinedBlock();
				if (stopped()) return 'stopped';
				// On the chain as it is now: the transaction before has been mined
				// since the last read, or the wallet's prompt stood open a while
				chainMoved();
			}
			await this.#ask();
			if (stopped()) return 'stopped';
		}

		if (this.hash === null && this.id !== null && deferral) {
			const resolved = await deferral.resolve(this.id, signal);
			if (stopped()) return 'stopped';
			this.hash = resolved;
		}
		if (this.hash === null) throw new Web3TransactionError('unanswered');

		const landed = await this.#landed(this.hash);
		// Stopping ends the watch, not the transaction: the reads have followed
		// it, and what it can still do is kept
		if (stopped()) return 'stopped';
		if (landed.abandoned !== null) throw new Web3TransactionError(landed.abandoned);
		// A mined revert has to be checked for explicitly (see awaitMined)
		const problem = judgeMined({ hash: this.hash, id: this.id }, landed.receipt, deferral);
		if (problem) {
			// Not the transaction of a request that still stands. Any other is kept,
			// to be looked at, and cleared as the next run sends anew
			if (problem.stands) this.hash = null;
			throw problem.error;
		}

		this.status = 'success';
		return 'done';
	}

	// Asks the wallet, once however many runs wait for its answer. What it
	// answers with is kept whoever still waits, and with nobody waiting: it is
	// on its way to the chain, and forgotten it would be sent a second time
	#ask(): Promise<void> {
		const { send, deferral } = this.#options;
		this.#asking ??= (async () => {
			this.#chain = chainId();
			// Its own write, on its own chain: what the send does before it
			// writes moves neither
			return send(writeContractOn(this.#chain));
		})()
			.then((sent) => {
				if (deferral) this.id = sent;
				else this.hash = sent;
				// Stopped with a failure meanwhile: it stays failed, with a
				// transaction that may still be mined
				if (this.status === 'error') this.unmined = !deferral;
				else this.status = 'confirming';
				// No run is left to see it mined: its reads follow all the same.
				// A request is kept by whoever was handed it
				if (this.#abort === null && !deferral) void this.#landed(sent).catch(() => {});
			})
			.finally(() => {
				this.#asking = null;
			});
		return this.#asking;
	}

	// The transaction of `hash` seen mined: one wait however many runs come to
	// wait for it, and with none waiting (the wallet answered after a stop).
	// What its mining means is done here, once, whoever still follows:
	// - the reads follow it (`#minedOnce`);
	// - what it can still do is kept: a repricing is the transaction from now
	//   on, and what a cancellation or another transaction replaced is
	//   cleared, so the next run sends anew rather than waiting on a
	//   transaction that will never do this one's work;
	// - one stopped with a failure that did its work is a success, which no run
	//   is left to say.
	// A run that awaits it only says how it ended.
	#landed(hash: Hash): Promise<Landed> {
		if (this.#landing?.hash === hash) return this.#landing.ended;
		const ended = this.#mined(hash).then((mined): Landed => {
			this.#minedOnce(mined.receipt);
			const verdict = mined.replacement === null ? null : judgeReplacement(mined.replacement);
			this.unmined = false;
			// Its nonce is another transaction's: it is the one held still (one
			// whose own receipt the chain holds was replaced by nothing)
			if (verdict) {
				const followed = verdict.kind === 'follow' ? verdict.hash : null;
				// A request stands: the transaction that was to carry it out was
				// replaced, not the request, which is resolved again. Unless it is
				// that transaction, and goes with it
				if (isTransactionItself(this.id, hash)) this.id = followed;
				this.hash = followed;
			}
			// Whether a request was carried out only its own judgement says
			const didItsWork =
				this.hash !== null && mined.receipt.status === 'success' && !this.#options.deferral;
			if (this.status === 'error' && didItsWork) {
				this.status = 'success';
				this.error = null;
			}
			return {
				receipt: mined.receipt,
				abandoned: verdict?.kind === 'abandon' ? verdict.reason : null
			};
		});
		const landing = { hash, ended };
		this.#landing = landing;
		// Held while it lasts: once it has ended, the next run asks the chain
		// what became of the transaction, and a wait that failed is begun again
		const over = () => {
			if (this.#landing === landing) this.#landing = null;
		};
		ended.then(over, over);
		return ended;
	}

	// The wait for `hash` to be mined, with the transaction's own record
	// where the node it was sent through hands one back
	async #mined(hash: Hash) {
		const { lookUpSent, deferral } = this.#options;
		// The record held is of this transaction, or there is none: asked for
		// here, and for nothing else
		if (lookUpSent && !deferral && this.#sent?.hash !== hash) {
			this.#sent = await findSent(hash, lookUpSent);
		}
		return awaitMined(this.#chain, hash, this.#sent);
	}

	// The reads follow each receipt of its own once, whichever comes upon it
	// first: the wait for it, run or not, or a run that finds it mined after
	// its wait failed. Mined either way, gas was spent; mined successfully, a
	// transaction of the account's changed what it names. The block is noted
	// first: the reads are made at it or a later one; and its sender's nonce,
	// which is spent whatever it did, so the next count of those waiting knows
	#minedOnce(receipt: TransactionReceipt) {
		if (this.#followed.has(receipt.transactionHash)) return;
		this.#followed.add(receipt.transactionHash);
		noteMinedBlock(this.#chain, receipt);
		noteMinedTransaction(this.#chain, receipt);
		this.refreshed = invalidate(receipt.status === 'success' ? this.#options.invalidates : []);
	}
}
