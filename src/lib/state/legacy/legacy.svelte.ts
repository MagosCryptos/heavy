// The connected account's positions on Liquity V2-Legacy, for the banner
// that points them out and the /legacy page that winds them down

import { isLegacyCheckEnabled } from '#lib/internals/web3/env.js';
import {
	hasLegacyPositions,
	readLegacyPositions,
	type LegacyPositions
} from '#lib/internals/legacy/positions.js';
import {
	legacyCloseBlocker,
	legacyLastLoanWarning,
	type LegacyTrove
} from '#lib/internals/protocol/rules.js';
import type { Address } from '#lib/types/index.js';
import { Web3Value } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';

// The connected account's: another account's are never shown as this one's,
// and with the check off, or no account connected, nothing is read. With no
// period, and read again only after a transaction on Legacy: the read walks
// every legacy branch, and the banner is on every page
const ofTheAccount = {
	label: 'read legacy positions',
	read: readLegacyPositions,
	of: (): [Address] | null => {
		// The account first: it is what this follows, whatever the check says
		const account = wallet.address;
		return isLegacyCheckEnabled() && account ? [account] : null;
	},
	every: Infinity,
	invalidatedBy: 'legacy' as const
};

class Legacy {
	// Two values of the one reader for the account, read once for both and
	// again after a transaction. The banner shows `#noticed` on every page for
	// the whole session, so its value is read as an account connects and never
	// comes to be shown again. The /legacy page shows `#positions`, which comes
	// to be shown at each visit and is read then: the page acts on them, and
	// they may have changed since the wallet connected
	#noticed = new Web3Value(ofTheAccount);
	#positions = new Web3Value(ofTheAccount);

	// Getters, not $deriveds: a page that reads one shows the positions (Web3Value)

	/** What the /legacy page lists */
	get positions(): LegacyPositions | null {
		return this.#positions.current;
	}

	get loading(): boolean {
		return this.#positions.loading;
	}

	/** The positions are being read, first or again: what a Retry of them says */
	get reading(): boolean {
		return this.#positions.reading;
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

	/** What to know of a loan that is one of its branch's last two: the second can't be closed; null for any other */
	lastLoanWarning(trove: LegacyTrove): string | null {
		return legacyLastLoanWarning(trove);
	}

	/** Read the account's legacy positions again, without waiting: the alert's Retry */
	refresh(): void {
		this.#positions.refresh();
	}
}

export const legacy = new Legacy();
