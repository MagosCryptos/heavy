// The connected account's positions on Liquity V2-Legacy, for the banner
// that points them out and the /legacy page that winds them down

import { isLegacyCheckEnabled } from '#lib/web3/env.js';
import {
	hasLegacyPositions,
	readLegacyPositions,
	type LegacyPositions
} from '#lib/legacy/positions.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import type { Address } from '#lib/types/index.js';
import { registerAccountStore } from './accountStores.js';
import { onInvalidate } from '#lib/utils/invalidation.js';

class LegacyStore {
	positions = $state<LegacyPositions | null>(null);
	loading = $state(false);
	error = $state<Error | null>(null);

	hasAny = $derived(this.positions !== null && hasLegacyPositions(this.positions));

	// Latest-wins: a slow read for the previous account mustn't land over
	// the current one's
	#guard = createSequenceGuard();
	// The account positions belong to, lowercased
	#account: string | null = null;
	// The same, as it was given
	#address: Address | null = null;

	/** Read the account's legacy positions; nothing when the check is off */
	async fetch(account: Address) {
		if (!isLegacyCheckEnabled()) return;
		const key = account.toLowerCase();
		this.#address = account;
		if (this.#account !== key) {
			this.#account = key;
			this.positions = null;
		}
		const token = this.#guard.next();
		this.loading = true;
		this.error = null;
		try {
			const positions = await readLegacyPositions(account);
			if (!this.#guard.isCurrent(token)) return;
			this.positions = positions;
		} catch (e) {
			if (!this.#guard.isCurrent(token)) return;
			console.error('Failed to read legacy positions:', e);
			this.error = e instanceof Error ? e : new Error('Failed to read legacy positions');
		} finally {
			if (this.#guard.isCurrent(token)) this.loading = false;
		}
	}

	/** Read the positions of the account last read again; nothing when there was none */
	refetch() {
		return this.#address ? this.fetch(this.#address) : undefined;
	}

	clear() {
		this.#guard.invalidate();
		this.#account = null;
		this.#address = null;
		this.positions = null;
		this.loading = false;
		this.error = null;
	}
}

export const legacy = new LegacyStore();
registerAccountStore(legacy, () => legacy.clear());

// A transaction changed the account's positions on V2-Legacy: read them again if they were read
onInvalidate('legacy', () => (legacy.positions !== null ? legacy.refetch() : undefined));
