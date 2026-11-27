// How many transactions an account has sent that aren't mined yet, from this
// app or any other. A new one takes the next nonce, so it waits behind them.
// The app keeps no record of what it sent (docs/decisions.md), and a wallet
// tells a page nothing of its queue: the RPC's view of the mempool is what
// there is. It misses a transaction sent through a private relay (MetaMask
// Smart Transactions, Flashbots Protect, MEV Blocker) until it is mined, and
// it can't see a smart account's, which a bundler holds, or a Safe's, which
// the Safe Transaction Service does.

import { getTransactionCount } from '@wagmi/core';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig } from './config.js';

/** Throws when either count can't be read */
export async function readWaitingTransactionCount(account: Address): Promise<number> {
	// The pending count first: a transaction that is mined between the two
	// reads then counts in both, rather than looking like one still waiting
	const pending = await getTransactionCount(wagmiConfig, {
		address: account,
		blockTag: 'pending'
	});
	const mined = await getTransactionCount(wagmiConfig, { address: account, blockTag: 'latest' });
	// A node whose mempool is behind its chain can say fewer are pending than mined
	return Math.max(0, pending - mined);
}
