// The connected account's positions on Liquity V2-Legacy, for the banner
// that points them out and the /legacy page that winds them down

import { isLegacyCheckEnabled } from '#lib/internals/web3/env.js';
import {
	hasLegacyPositions,
	readLegacyPositions,
	type LegacyPositions
} from '#lib/internals/legacy/positions.js';
import { legacyCloseBlocker, type LegacyTrove } from '#lib/internals/protocol/rules.js';
import { Web3Query } from '#lib/query/index.js';
import type { Address } from '#lib/types/index.js';
import { registerAccountStore } from './accountStores.js';

class LegacyStore {
	// Keyed by the account, so a slow read for the previous one doesn't land
	// over the current one's. A transaction on V2-Legacy reads the account's
	// again, once one was read (never with the check off: nothing is)
	#positions = new Web3Query<LegacyPositions, Address>({
		key: ['legacyPositions'],
		argKey: (account) => account.toLowerCase(),
		read: (_previous, account) => readLegacyPositions(account),
		label: 'read legacy positions',
		invalidatedBy: 'legacy'
	});

	positions = $derived(this.#positions.current);
	loading = $derived(this.#positions.loading);
	error = $derived(this.#positions.error);

	hasAny = $derived(this.positions !== null && hasLegacyPositions(this.positions));

	/**
	 * Why a loan can't be closed from here, or null when it can: closing
	 * repays its debt in legacy BOLD, which the account may not hold
	 */
	closeBlocker(trove: LegacyTrove): string | null {
		return legacyCloseBlocker(trove, this.positions?.boldBalance ?? 0n);
	}

	/** Read the account's legacy positions again, without waiting; nothing when the check is off */
	refresh(account: Address): void {
		if (isLegacyCheckEnabled()) this.#positions.refresh(account);
	}

	clear() {
		this.#positions.forget();
	}
}

export const legacy = new LegacyStore();
registerAccountStore(legacy, () => legacy.clear());
