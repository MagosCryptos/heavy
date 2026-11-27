// The connected account's transactions that aren't mined yet, sent from this
// app or any other, behind the banner that says a new one would queue behind
// them. The app keeps no record of what it sent (docs/decisions.md): a reload
// mid-transaction finds it here, from the chain, as does a transaction sent
// in another tab or app. Checked when an account connects, then polled while
// some are waiting.

import { readWaitingTransactionCount } from '#lib/internals/web3/index.js';
import { CachedResource } from '#lib/utils/reactive/cachedResource.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { invalidate, DATA_TAGS } from '#lib/utils/reactive/invalidation.js';
import type { Address } from '#lib/types/index.js';
import { registerAccountStore } from './accountStores.js';

class WaitingTransactionsStore {
	// Keyed by the account, so a slow read for the previous one doesn't land
	// over the current one's
	#count = new CachedResource<number, Address>({
		key: ['waitingTransactions'],
		argKey: (account) => account.toLowerCase(),
		read: async (previous, account) => {
			const waiting = await readWaitingTransactionCount(account);
			// They have landed: what they changed is out of date wherever it is
			// shown, and the app can't tell what that was
			if (previous !== null && previous > 0 && waiting === 0) void invalidate(DATA_TAGS);
			return waiting;
		},
		label: 'check for transactions waiting to be mined',
		fallbackMessage: 'Failed to check for transactions waiting to be mined'
	});

	/** How many are waiting; 0 until a count lands */
	count = $derived(this.#count.current ?? 0);

	fetch(account: Address) {
		return this.#count.fetch(account);
	}

	/** Count again once a block, until the returned stop */
	watch(): () => void {
		return this.#count.start(BLOCK_TIME_MS);
	}

	clear() {
		this.#count.clear();
	}
}

export const waitingTransactions = new WaitingTransactionsStore();
registerAccountStore(waitingTransactions, () => waitingTransactions.clear());
