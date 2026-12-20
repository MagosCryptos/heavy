// What the counts have shown of each account's nonces: how many of its
// transactions the chain has mined, and how many it will have once those seen
// waiting are. A count is two readings, often answered by different nodes
// behind one RPC. A node a block behind still holds a just-mined transaction
// as pending, and a node that never heard of a stuck one says nothing is
// waiting. So what they have shown is kept, per account and chain: the count
// mined only goes up, and the transactions seen waiting are waiting until the
// mined count passes them. A transaction dropped from every mempool is then
// counted until the page reloads, or until another takes its nonce and is
// mined: a flow held behind it asks before it sends, which is the safe way to
// be wrong.

import type { Address, Hash } from 'viem';
import { hashKey } from './cache.svelte.js';
import { chainId } from './position.js';

/** The nonces of one account on one chain */
export class Nonces {
	// The transaction count the chain is known to have reached
	#mined = 0;
	// The count it reaches once every transaction seen waiting is mined
	#queued = 0;
	// Settles once all that are seen waiting have landed, when the next one begins
	#landing: Promise<void>;
	#landed!: () => void;
	// Transactions of the account's that were seen mined, whose nonces aren't read yet
	readonly #unread = new Set<Hash>();

	constructor() {
		this.#landing = this.#nextLanding();
	}

	#nextLanding(): Promise<void> {
		return new Promise((settle) => (this.#landed = settle));
	}

	/** Its transactions seen mined whose nonces a count has still to read */
	get unread(): Hash[] {
		return [...this.#unread];
	}

	/**
	 * Notes what a count's readings showed, and says how many wait since. All
	 * of it is changed here, in one go: those that waited have `landed` when
	 * this takes them from some to none, so each landing is told once, by
	 * whichever count comes upon it first. `read` is the nonce of each
	 * transaction of `unread` that could be read.
	 */
	counted(counts: { pending: number; latest: number; read: ReadonlyMap<Hash, number> }): {
		waiting: number;
		landed: boolean;
	} {
		const waited = this.#queued > this.#mined;
		for (const hash of counts.read.keys()) this.#unread.delete(hash);
		const spent = [...counts.read.values()].map((nonce) => nonce + 1);
		this.#mined = Math.max(this.#mined, counts.latest, ...spent);
		// A node whose mempool is behind its chain can say fewer are pending than mined
		this.#queued = Math.max(this.#queued, counts.pending, this.#mined);
		const waiting = this.#queued - this.#mined;
		const landed = waited && waiting === 0;
		if (landed) {
			this.#landed();
			this.#landing = this.#nextLanding();
		}
		return { waiting, landed };
	}

	/** One of its transactions was mined */
	mined(hash: Hash): void {
		this.#unread.add(hash);
	}

	/**
	 * Settles once all that wait have landed, whichever count sees it: taken by
	 * whoever waits for them to before it counts them, so that one it comes to
	 * wait for late is not missed. The count alone doesn't tell it: it is above
	 * 0 again when another is sent right after.
	 */
	landing(): Promise<void> {
		return this.#landing;
	}
}

const accounts = new Map<string, Nonces>();

/** The nonces of `account` on the chain the app reads, whatever the case it is written in */
export function noncesOf(account: Address): Nonces {
	const key = hashKey([chainId(), account]);
	let nonces = accounts.get(key);
	if (!nonces) accounts.set(key, (nonces = new Nonces()));
	return nonces;
}

/**
 * A transaction was mined, reverted or not: its sender's nonce is spent,
 * whatever a node that hasn't seen the block says. Its nonce is read at the
 * next count (a node that holds it as pending still knows it).
 */
export function noteMinedTransaction(receipt: { from: Address; transactionHash: Hash }): void {
	noncesOf(receipt.from).mined(receipt.transactionHash);
}

/** Forgets what was seen of every account (the test kit) */
export function forgetNonces(): void {
	accounts.clear();
}
