// The connected account's transactions that aren't mined yet, sent from this
// app or any other, behind the banner that says a new one would queue behind
// them. The app keeps no record of what it sent (docs/decisions.md): a reload
// mid-transaction finds it here, from the chain, as does a transaction sent
// in another tab or app. Counted when an account connects, then once a block
// while some are waiting.

import { readWaitingTransactionCount } from '#lib/internals/web3/index.js';
import { DATA_TAGS, invalidate, Web3Value } from '#lib/query/index.js';
import type { Address } from '#lib/types/index.js';
import { wallet } from './wallet.svelte.js';

// How many each account had waiting at its last count
const lastCount = new Map<string, number>();

// An account's count. Once those that waited have landed, what they changed
// is out of date wherever it is shown, and the app can't tell what that was:
// everything is read again, this count too. So the landing is told by what
// was counted last, kept here, and not by the value held: the count that
// tells it is replaced by the one it asks for, and a landing told by the
// value held would be told again by that one, without end
async function countWaiting(account: Address) {
	const waiting = await readWaitingTransactionCount(account);
	const before = lastCount.get(account.toLowerCase());
	lastCount.set(account.toLowerCase(), waiting);
	if (before !== undefined && before > 0 && waiting === 0) void invalidate(DATA_TAGS);
	return waiting;
}

class WaitingTransactionsStore {
	// Counted as the banner comes to show it (an account connected or
	// switched) and after a transaction, and with no period: the count is two
	// requests that no multicall carries, and the banner is on every page
	#count = new Web3Value({
		label: 'check for transactions waiting to be mined',
		read: countWaiting,
		of: () => (wallet.address ? [wallet.address] : null),
		every: Infinity
	});

	// The same count once a block, while some are waiting: a second value of
	// the reader for the account, which reads for nobody while nothing waits
	#recount = new Web3Value({
		label: 'check for transactions waiting to be mined',
		read: countWaiting,
		of: () => (wallet.address && (this.#count.current ?? 0) > 0 ? [wallet.address] : null)
	});

	/** How many are waiting; 0 until a count lands. A getter: reading it shows the count (Web3Value) */
	get count(): number {
		void this.#recount.current;
		return this.#count.current ?? 0;
	}

	/**
	 * Count the connected account's waiting transactions again, without
	 * waiting: as a flow is held behind some (txContext)
	 */
	refresh(): void {
		this.#count.refresh();
	}
}

export const waitingTransactions = new WaitingTransactionsStore();
