// What the counts have shown of each account's nonces: how many of its
// transactions the chain has mined, and how many it will have once those seen
// waiting are. A count is two readings, often answered by different nodes
// behind one RPC: how many it has sent, by the node's mempool, and how many
// are mined, at the block the reads are made at. A block may hold one mined
// after that one, and a node that never heard of a stuck one says nothing is
// waiting. So what they have shown is kept, per account and chain: the count
// mined only goes up, and the transactions seen waiting are waiting until the
// mined count passes them. A transaction dropped from every mempool is then
// counted until the page reloads, or until another takes its nonce and is
// mined: a flow held behind it asks before it sends, which is the safe way to
// be wrong. And a transaction can be sent and mined between two counts, never
// shown waiting: the count that finds the chain past all it had shown sent
// says so (`unseen`), unless the layer's own account for it.

import type { Address, Hash } from './sharedPackages.js';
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
	// A count has shown its readings
	#counted = false;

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
	 * How many of its transactions the counts have shown mined, and how many
	 * sent, mined or still waiting. Null until a count has shown either:
	 * nothing is known of the account then, which is not the same as none sent.
	 */
	get shown(): { mined: number; sent: number } | null {
		return this.#counted ? { mined: this.#mined, sent: this.#queued } : null;
	}

	/**
	 * Notes what a count's readings showed, and says how many wait since. All
	 * of it is changed here, in one go: those that waited have `landed` when
	 * this takes them from some to none, so each landing is told once, by
	 * whichever count comes upon it first. `unseen` says the chain has mined
	 * past all the counts had shown sent, by more than the layer's own: sent
	 * from elsewhere, or by a wallet whose answer never came, and mined between
	 * two counts, which is told once too. `read` is the nonce of each
	 * transaction of `unread` that could be read.
	 */
	counted(counts: { pending: number; mined: number; read: ReadonlyMap<Hash, number> }): {
		waiting: number;
		landed: boolean;
		unseen: boolean;
	} {
		const waited = this.#queued > this.#mined;
		// The most the counts had shown sent, once one had shown anything
		const sent = this.#counted ? this.#queued : null;
		this.#counted = true;
		for (const hash of counts.read.keys()) this.#unread.delete(hash);
		const own = [...counts.read.values()];
		this.#mined = Math.max(this.#mined, counts.mined, ...own.map((nonce) => nonce + 1));
		// A node whose mempool is behind its chain can say fewer are pending than mined
		this.#queued = Math.max(this.#queued, counts.pending, this.#mined);
		const waiting = this.#queued - this.#mined;
		const landed = waited && waiting === 0;
		const unseen =
			sent !== null && this.#mined - sent > own.filter((nonce) => nonce >= sent).length;
		if (landed) {
			this.#landed();
			this.#landing = this.#nextLanding();
		}
		return { waiting, landed, unseen };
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

/** The nonces of `account`, whatever the case it is written in, on `chain`: the one the app reads, when left out */
export function noncesOf(account: Address, chain = chainId()): Nonces {
	const key = hashKey([chain, account]);
	let nonces = accounts.get(key);
	if (!nonces) accounts.set(key, (nonces = new Nonces()));
	return nonces;
}

/**
 * A transaction was mined on `chain`, reverted or not: its sender's nonce is
 * spent, whatever a node that hasn't seen the block says. Its nonce is read at
 * the next count (a node that holds it as pending still knows it).
 */
export function noteMinedTransaction(
	chain: number,
	receipt: { from: Address; transactionHash: Hash }
): void {
	noncesOf(receipt.from, chain).mined(receipt.transactionHash);
}

/** Forgets what was seen of every account (the test kit) */
export function forgetNonces(): void {
	accounts.clear();
}
