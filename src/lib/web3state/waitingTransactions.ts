// How many transactions an account has sent that aren't mined yet, from this
// app or any other. A new one takes the next nonce, so it waits behind them.
// The layer keeps no record of what it sent, and a wallet tells a page nothing
// of its queue: the RPC's view of the mempool is what there is. It misses a
// transaction sent through a private relay (MetaMask Smart Transactions,
// Flashbots Protect, MEV Blocker) until it is mined, and it can't see a smart
// account's, which a bundler holds, or a multisig's, which its own service
// does.

import { clientGetTransaction, clientGetTransactionCount } from './clientActions.js';
import type { Address, Hash } from './sharedPackages.js';
import { minedCount } from './chain.js';
import { clientOf, signerSettings } from './config.js';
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
	const chain = chainId();
	const client = clientOf(chain);
	const nonces = noncesOf(account);
	const { unread } = nonces;
	// The pending count first: where the head has to be asked for, a
	// transaction mined between the two reads then counts in both, rather than
	// looking like one still waiting
	const pending = await clientGetTransactionCount(client, {
		address: account,
		blockTag: 'pending'
	});
	const read = new Map<Hash, number>();
	const [{ count: mined, block }] = await Promise.all([
		minedCount({ address: account, chainId: chain }),
		...unread.map(async (hash) => {
			try {
				read.set(hash, (await clientGetTransaction(client, { hash })).nonce);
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

/**
 * The count for an account: one value, whoever makes it, read once a block
 * while it is shown unless `every` says otherwise
 */
export function valueOfWaiting(
	of: () => Address | null | undefined,
	every?: number
): Web3Value<number> {
	return new Web3Value({
		label: 'check for transactions waiting to be mined',
		read: countWaiting,
		of: () => {
			const account = of();
			return account ? [account] : null;
		},
		every
	});
}

class WaitingTransactions {
	// The connected account, as the app says it. Shown before the layer is told
	// who signs (`configure({ signer })`) the count fails, as a send does: no
	// effect follows the settings, so it would say 0 for as long as it is shown
	#account = () => signerSettings().account();
	// With no period, being two requests that no multicall carries: read as it
	// comes to be shown, after a transaction, and by whoever asks
	#count = valueOfWaiting(this.#account, Infinity);

	// The same count once a block, while some are waiting: a second value of
	// the reader for the account, which reads for nobody while nothing waits
	#recount = valueOfWaiting(() => ((this.#count.current ?? 0) > 0 ? this.#account() : null));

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
