// The connected account's positions on Liquity V2-Legacy, for the banner
// that points them out and the /legacy page that winds them down

import { isLegacyCheckEnabled } from '#lib/internals/web3/env.js';
import {
	hasLegacyPositions,
	readLegacyPositions,
	type LegacyPositions
} from '#lib/internals/legacy/positions.js';
import { legacyCloseBlocker, type LegacyTrove } from '#lib/internals/protocol/rules.js';
import { Web3Value } from '#lib/query/index.js';
import { wallet } from './wallet.svelte.js';

// The connected account's, keyed by the account, so another account's are
// never shown as this one's; with the check off, or no account connected,
// nothing is read
const ofTheAccount = {
	label: 'read legacy positions',
	source: () => {
		const account = wallet.address;
		return isLegacyCheckEnabled() && account
			? {
					key: ['legacyPositions', account.toLowerCase()],
					read: () => readLegacyPositions(account)
				}
			: null;
	},
	invalidatedBy: 'legacy'
} as const;

class LegacyStore {
	// Two values of the one key, read once for both and again after a
	// transaction on V2-Legacy. The banner shows `#noticed` on every page for
	// the whole session, so its value is read as an account connects and never
	// comes to be shown again. The /legacy page shows `#positions`, which comes
	// to be shown at each visit and is read then: the page acts on them, and
	// they may have changed since the wallet connected
	#noticed = new Web3Value<LegacyPositions>(ofTheAccount);
	#positions = new Web3Value<LegacyPositions>(ofTheAccount);

	// Getters, not $deriveds: a page that reads one shows the positions (Web3Value)

	/** What the /legacy page lists */
	get positions(): LegacyPositions | null {
		return this.#positions.current;
	}

	get loading(): boolean {
		return this.#positions.loading;
	}

	get error(): Error | null {
		return this.#positions.error;
	}

	/** Whether the account has any: what the banner shows */
	get hasAny(): boolean {
		const positions = this.#noticed.current;
		return positions !== null && hasLegacyPositions(positions);
	}

	/**
	 * Why a loan can't be closed from here, or null when it can: closing
	 * repays its debt in legacy BOLD, which the account may not hold
	 */
	closeBlocker(trove: LegacyTrove): string | null {
		return legacyCloseBlocker(trove, this.positions?.boldBalance ?? 0n);
	}

	/** Read the account's legacy positions again, without waiting: the alert's Retry */
	refresh(): void {
		this.#positions.refresh();
	}
}

export const legacy = new LegacyStore();
