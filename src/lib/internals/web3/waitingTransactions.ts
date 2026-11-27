// How many transactions an account has sent that aren't mined yet, from this
// app or any other. A new one takes the next nonce, so it waits behind them.
// The app keeps no record of what it sent (docs/decisions.md), and a wallet
// tells a page nothing of its queue: the RPC's view of the mempool is what
// there is. It misses a transaction sent through a private relay (MetaMask
// Smart Transactions, Flashbots Protect, MEV Blocker) until it is mined, and
// it can't see a smart account's, which a bundler holds, or a Safe's, which
// the Safe Transaction Service does.
//
// Each count is two readings, often answered by different nodes behind one
// RPC. A node a block behind still holds a just-mined transaction as pending,
// and a node that never heard of a stuck one says nothing is waiting. So what
// the readings have shown is kept, per account: the count mined only goes up,
// and the transactions seen waiting are waiting until the mined count passes
// them. A transaction dropped from every mempool is then counted until the
// page reloads, or until another takes its nonce and is mined: a flow held
// behind it asks before it sends, which is the safe way to be wrong.

import { getTransaction, getTransactionCount } from '@wagmi/core';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig } from './config.js';

interface Seen {
	/** The transaction count the chain is known to have reached */
	mined: number;
	/** The count it reaches once every transaction seen waiting is mined */
	queued: number;
	/** Transactions of the account's that this app saw mined, whose nonces aren't read yet */
	minedHashes: `0x${string}`[];
}

const seen = new Map<string, Seen>();

function seenFor(account: Address): Seen {
	const key = account.toLowerCase();
	let known = seen.get(key);
	if (!known) {
		known = { mined: 0, queued: 0, minedHashes: [] };
		seen.set(key, known);
	}
	return known;
}

/**
 * A transaction `account` sent was mined: its nonce is spent, whatever a node
 * that hasn't seen the block says. Read at the next count (a node that holds
 * it as pending still knows its nonce).
 */
export function noteMinedTransaction(account: Address, hash: `0x${string}`): void {
	seenFor(account).minedHashes.push(hash);
}

/** The nonce after `hash`'s, or null when it can't be read now */
async function nonceAfter(hash: `0x${string}`): Promise<number | null> {
	try {
		return (await getTransaction(wagmiConfig, { hash })).nonce + 1;
	} catch {
		return null;
	}
}

/** Throws when either count can't be read */
export async function readWaitingTransactionCount(account: Address): Promise<number> {
	const known = seenFor(account);
	const hashes = [...known.minedHashes];
	// The pending count first: a transaction that is mined between the two
	// reads then counts in both, rather than looking like one still waiting
	const pending = await getTransactionCount(wagmiConfig, {
		address: account,
		blockTag: 'pending'
	});
	const [latest, ...after] = await Promise.all([
		getTransactionCount(wagmiConfig, { address: account, blockTag: 'latest' }),
		...hashes.map(nonceAfter)
	]);

	const readHashes = hashes.filter((_, i) => after[i] !== null);
	known.minedHashes = known.minedHashes.filter((hash) => !readHashes.includes(hash));
	known.mined = Math.max(known.mined, latest, ...after.map((n) => n ?? 0));
	// A node whose mempool is behind its chain can say fewer are pending than mined
	known.queued = Math.max(known.queued, pending, known.mined);
	return known.queued - known.mined;
}
