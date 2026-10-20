// The connected account's positions on Liquity V2-Legacy, for the banner
// that points them out and the /legacy page that winds them down

import { isLegacyCheckEnabled } from '#lib/internals/web3/env.js';
import {
	hasLegacyPositions,
	readLegacyPositions,
	type LegacyPositions
} from '#lib/internals/legacy/positions.js';
import { Remote } from '#lib/utils/reactive/remote.svelte.js';
import type { Address } from '#lib/types/index.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/reactive/invalidation.js';

class LegacyStore {
	// Keyed by the account, so a slow read for the previous one doesn't land
	// over the current one's
	#remote = new Remote<LegacyPositions, Address>({
		key: ['legacyPositions'],
		argKey: (account) => account.toLowerCase(),
		read: (_previous, account) => readLegacyPositions(account),
		label: 'read legacy positions',
		fallbackMessage: 'Failed to read legacy positions'
	});

	positions = $derived(this.#remote.current);
	loading = $derived(this.#remote.loading);
	error = $derived(this.#remote.error);

	hasAny = $derived(this.positions !== null && hasLegacyPositions(this.positions));

	// The account last read, as it was given
	#address: Address | null = null;

	/** Read the account's legacy positions; nothing when the check is off */
	async fetch(account: Address) {
		if (!isLegacyCheckEnabled()) return;
		this.#address = account;
		await this.#remote.fetch(account);
	}

	/** Read the positions of the account last read again; nothing when there was none */
	refetch() {
		return this.#address ? this.fetch(this.#address) : undefined;
	}

	clear() {
		this.#address = null;
		this.#remote.clear();
	}
}

export const legacy = new LegacyStore();
registerAccountStore(legacy, () => legacy.clear());

// A transaction changed the account's positions on V2-Legacy: read them again (nothing, if no
// account was read)
onInvalidate('legacy', () => legacy.refetch());
