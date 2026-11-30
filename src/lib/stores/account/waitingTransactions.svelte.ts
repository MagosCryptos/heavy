// The connected account's transactions that aren't mined yet, sent from this
// app or any other, behind the banner that says a new one would queue behind
// them. The app keeps no record of what it sent (docs/decisions.md): a reload
// mid-transaction finds it here, from the chain, as does a transaction sent
// in another tab or app. Counted when an account connects, then once a block
// while some are waiting.

import { readWaitingTransactionCount } from '#lib/internals/web3/index.js';
import { DATA_TAGS, invalidate, Web3Value } from '#lib/query/index.js';
import { wallet } from './wallet.svelte.js';

class WaitingTransactionsStore {
	// The connected account's, counted as the banner comes to show it (an
	// account connected or switched). Keyed by the account, so another
	// account's count is never shown as this one's
	#count = new Web3Value<number>({
		label: 'check for transactions waiting to be mined',
		source: () => {
			const account = wallet.address;
			if (!account) return null;
			return {
				key: ['waitingTransactions', account.toLowerCase()],
				read: async (previous: number | null) => {
					const waiting = await readWaitingTransactionCount(account);
					// They have landed: what they changed is out of date wherever it
					// is shown, and the app can't tell what that was
					if (previous !== null && previous > 0 && waiting === 0) void invalidate(DATA_TAGS);
					return waiting;
				}
			};
		}
	});

	/** How many are waiting; 0 until a count lands. A getter: reading it shows the count (Web3Value) */
	get count(): number {
		return this.#count.current ?? 0;
	}

	/**
	 * Count the connected account's waiting transactions again, without
	 * waiting: once a block while some are waiting (the banner), and as a flow
	 * is held behind some (txContext)
	 */
	refresh(): void {
		this.#count.refresh();
	}
}

export const waitingTransactions = new WaitingTransactionsStore();
