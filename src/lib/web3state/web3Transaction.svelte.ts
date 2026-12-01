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

import { getTransactionReceipt, type Config } from '@wagmi/core';
import type { Hash, TransactionReceipt } from 'viem';
import { chainMoved } from './calls.js';
import { invalidate, type Tag } from './invalidation.js';
import {
	awaitMined,
	isReceiptWaitFailure,
	judgeReplacement,
	noteMinedBlock,
	readsReachMinedBlock,
	reconcileSent,
	type Deferral
} from './mining.js';

interface Web3TransactionOptions {
	/** The read config: receipts and the chain head are read through it */
	wagmi: Config;
	/**
	 * Asks the wallet and returns what it hands back: the transaction's hash,
	 * or with `deferral` the id of a request. It sends and does not wait.
	 * Called once for each transaction that has to be sent: never again while
	 * one it sent can still land
	 */
	send: () => Promise<Hash>;
	/**
	 * The kinds of data it changes (what a value names as `invalidatedBy`),
	 * read again once it is mined; an empty list for one that changes nothing
	 * a value names (an approval). Every value that names no tag is read again
	 * after it either way
	 */
	invalidates: readonly Tag[];
	/** How a request is followed, for an account whose wallet hands back one in place of a hash */
	deferral?: Deferral;
	/** Told of the receipt of each transaction of its own that was mined, reverted or not, while it is still followed */
	onMined?: (receipt: TransactionReceipt) => void;
}

/**
 *     const approval = new Web3Transaction({
 *       wagmi: wagmiConfig,
 *       send: () => writeContract(walletConfig, { ...approve }),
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
	// Which run is the current one: an earlier one touches nothing more
	#runs = 0;
	// Ends the current run's wait for a request to be resolved; null once the
	// run is over or stopped, so while the wallet is asked and no run waits for it
	#abort: AbortController | null = null;
	// The wallet's answer to the ask in progress, for whichever run waits for
	// it: asked again while its prompt is open, it would send a second
	// transaction for the same work
	#asking: Promise<void> | null = null;
	// How many runs have begun, and the hash `onMined` was last told of
	#begun = 0;
	#toldOf: Hash | null = null;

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
		this.#begun++;
		const run = this.#runs;
		const abort = new AbortController();
		this.#abort = abort;
		const stopped = () => run !== this.#runs;

		this.error = null;
		this.unmined = false;
		if (this.status === 'error') this.status = 'idle';

		try {
			return await this.#see(stopped, abort.signal);
		} catch (error) {
			if (stopped()) return 'stopped';
			this.error = error;
			this.status = 'error';
			// A request not yet carried out is kept by whoever holds it
			this.unmined = !this.#options.deferral && isReceiptWaitFailure(error);
			throw error;
		} finally {
			// Over, so nothing waits for an ask an earlier run left open: one
			// that fails before it reaches the ask (the reads behind) is such
			if (!stopped()) this.#abort = null;
		}
	}

	/**
	 * Stop following it: the run in progress touches nothing more. The
	 * transaction itself can't be recalled, and one that is mined later still
	 * has its reads follow. With `error`, it has failed with it, and counts as
	 * `unmined` when it was sent.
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
		const { wagmi, invalidates, deferral } = this.#options;

		// What an earlier run sent, if anything
		let receipt: TransactionReceipt | null = null;
		if (this.hash) {
			receipt = await getTransactionReceipt(wagmi, { hash: this.hash }).catch(() => null);
			if (stopped()) return 'stopped';
			// Mined while nothing followed it
			if (receipt) this.#tellMined(receipt);
		}
		switch (reconcileSent({ hash: this.hash, id: this.id }, receipt, deferral)) {
			case 'complete':
				// Before the reads follow: they are made at this block or a later one
				if (receipt) noteMinedBlock(receipt.blockNumber);
				this.refreshed = invalidate(invalidates);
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
			await readsReachMinedBlock(wagmi);
			if (stopped()) return 'stopped';
			// On the chain as it is now: the transaction before has been mined
			// since the last read, or the wallet's prompt stood open a while
			chainMoved();
			// With the wallet still asked by an earlier run, its answer is waited
			// for: nothing is asked again while that prompt is open
			await this.#ask();
			if (stopped()) return 'stopped';
		}

		if (this.hash === null && this.id !== null && deferral) {
			const resolved = await deferral.resolve(this.id, signal);
			if (stopped()) return 'stopped';
			this.hash = resolved;
		}
		if (this.hash === null) throw new Error('Transaction hash unavailable');

		// A mined revert has to be checked for explicitly (see awaitMined)
		const mined = await awaitMined(wagmi, this.hash);
		// Before the stop is checked: stopping ends the watch, not the
		// transaction. Mined either way, gas was spent; mined successfully, a
		// transaction of the account's changed what it names. The block is
		// noted first: the reads that follow are made at it or a later one
		noteMinedBlock(mined.receipt.blockNumber);
		this.refreshed = invalidate(mined.receipt.status === 'success' ? invalidates : []);
		if (stopped()) return 'stopped';
		this.#tellMined(mined.receipt);

		if (mined.replacement !== null) {
			const verdict = judgeReplacement(mined.replacement);
			if (verdict.kind === 'abandon') {
				// Cleared, so the next run sends anew rather than waiting on a
				// transaction that will never do this one's work
				this.hash = null;
				this.id = null;
				throw new Error(verdict.message);
			}
			// Follow the repriced transaction from here on
			this.hash = verdict.hash;
		}

		if (mined.receipt.status !== 'success') throw new Error('Transaction reverted on-chain');

		if (this.id !== null && deferral) {
			const problem = deferral.judge(mined.receipt.logs, this.id);
			if (problem) {
				this.hash = null;
				if (problem.spent) this.id = null;
				throw new Error(problem.message);
			}
		}

		this.status = 'success';
		return 'done';
	}

	// Asks the wallet, once however many runs wait for its answer. What it
	// answers with is kept whoever still waits, and with nobody waiting: it is
	// on its way to the chain, and forgotten it would be sent a second time
	#ask(): Promise<void> {
		const { send, deferral } = this.#options;
		this.#asking ??= (async () => send())()
			.then((sent) => {
				if (deferral) this.id = sent;
				else this.hash = sent;
				// Stopped with a failure meanwhile: it stays failed, with a
				// transaction that may still be mined
				if (this.status === 'error') this.unmined = !deferral;
				else this.status = 'confirming';
				// No run is left to see it mined: its reads follow all the same.
				// A request is kept by whoever was handed it
				if (this.#abort === null && !deferral) void this.#seeMinedUnfollowed(sent);
			})
			.finally(() => {
				this.#asking = null;
			});
		return this.#asking;
	}

	// The wallet answered after the stop, and nothing runs: once the
	// transaction is mined the reads follow, as after a stop during its mining
	async #seeMinedUnfollowed(hash: Hash) {
		const { wagmi, invalidates } = this.#options;
		const begun = this.#begun;
		const mined = await awaitMined(wagmi, hash).catch(() => null);
		// A run begun meanwhile follows it, and has the reads follow
		if (!mined || begun !== this.#begun) return;
		noteMinedBlock(mined.receipt.blockNumber);
		this.refreshed = invalidate(mined.receipt.status === 'success' ? invalidates : []);
		this.unmined = false;
		if (mined.replacement !== null) {
			// The next run waits for the repriced one, or sends anew
			const verdict = judgeReplacement(mined.replacement);
			this.hash = verdict.kind === 'follow' ? verdict.hash : null;
		}
	}

	// Each receipt of its own once, however many runs come upon it
	#tellMined(receipt: TransactionReceipt) {
		if (this.#toldOf === this.hash) return;
		this.#toldOf = this.hash;
		this.#options.onMined?.(receipt);
	}
}
