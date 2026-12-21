// How many transactions an account has sent that aren't mined yet, from this
// app or any other. A new one takes the next nonce, so it waits behind them.
// The layer keeps no record of what it sent, and a wallet tells a page nothing
// of its queue: the RPC's view of the mempool is what there is. It misses a
// transaction sent through a private relay (MetaMask Smart Transactions,
// Flashbots Protect, MEV Blocker) until it is mined, and it can't see a smart
// account's, which a bundler holds, or a multisig's, which its own service
// does.

import { getTransaction, getTransactionCount } from '@wagmi/core';
import type { Address, Hash } from 'viem';
import { minedCount } from './chain.js';
import { config, flowSettings } from './config.js';
import { invalidate } from './invalidation.js';
import { noncesOf } from './nonces.js';
import { chainId, landedBy } from './position.js';
import { Web3Value } from './web3Value.svelte.js';

/**
 * The one reader of the count, on the chain the app reads: what a banner shows
 * and what a flow is held behind are one value of it, so one request. One of
 * the account's waits for as long as what is read of the chain is from before
 * it: those mined are counted at the block the reads are made at (chain.ts),
 * not at whichever block the node that answers calls the latest.
 *
 * Once those that waited have landed, or one is found mined that no count had
 * shown sent and the layer did not send, what they changed is out of date
 * wherever it is shown, and nothing says what that was: everything is read
 * again, this count too, and nothing from before the block the count was made
 * at, which holds them. Throws when either reading can't be had.
 */
async function countWaiting(account: Address): Promise<number> {
	const { wagmi } = flowSettings();
	const chain = chainId();
	const nonces = noncesOf(account);
	const { unread } = nonces;
	// The pending count first: where the head has to be asked for, a
	// transaction mined between the two reads then counts in both, rather than
	// looking like one still waiting
	const pending = await getTransactionCount(wagmi, {
		address: account,
		blockTag: 'pending',
		chainId: chain
	});
	const read = new Map<Hash, number>();
	const [{ count: mined, block }] = await Promise.all([
		minedCount(wagmi, { address: account, chainId: chain }),
		...unread.map(async (hash) => {
			try {
				read.set(hash, (await getTransaction(wagmi, { hash, chainId: chain })).nonce);
			} catch {
				// Left for the next count
			}
		})
	]);

	const { waiting, landed, unseen } = nonces.counted({ pending, mined, read });
	if (landed || unseen) {
		landedBy(chain, block);
		void invalidate();
	}
	return waiting;
}

const LABEL = 'check for transactions waiting to be mined';

/**
 * The count for an account: one value, whoever makes it. It has no period,
 * being two requests that no multicall carries: it is read as it comes to be
 * shown, after a transaction, and by whoever asks
 */
export function valueOfWaiting(of: () => Address | null | undefined): Web3Value<number> {
	return new Web3Value({
		label: LABEL,
		read: countWaiting,
		of: () => {
			const account = of();
			return account ? [account] : null;
		},
		every: Infinity
	});
}

class WaitingTransactions {
	// The connected account, as the app says it (`configure({ flows })`)
	#account = () => config.flows?.signer.account();
	#count = valueOfWaiting(this.#account);

	// The same count once a block, while some are waiting: a second value of
	// the reader for the account, which reads for nobody while nothing waits
	#recount = new Web3Value({
		label: LABEL,
		read: countWaiting,
		of: () => {
			const account = this.#account();
			return account && (this.#count.current ?? 0) > 0 ? [account] : null;
		}
	});

	/** How many are waiting; 0 until a count lands. Reading it shows the count, as a `Web3Value` is shown */
	get count(): number {
		void this.#recount.current;
		return this.#count.current ?? 0;
	}
}

/**
 * The connected account's transactions that aren't mined yet, sent from this
 * app or any other, for whoever says that a new one would queue behind them.
 * Counted as it comes to be shown (an account connected or switched, a reload
 * mid-transaction), after each transaction, and once a block while some wait.
 * A flow held behind some shows the same count.
 */
export const waitingTransactions = new WaitingTransactions();
