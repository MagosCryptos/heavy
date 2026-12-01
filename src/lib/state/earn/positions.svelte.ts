import type { CollateralSymbol, EarnPosition } from '#lib/types/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { Web3Value } from '#lib/web3state/index.js';
import { readEarnPositions } from '#lib/internals/earn/positions.js';

const NO_POSITIONS: EarnPosition[] = [];

// Svelte 5 runes-based positions state object
class Positions {
	// The connected account's earn positions (Stability Pool deposits), read
	// while a page shows them and again once a block: a liquidation against a
	// pool, someone else's transaction, takes part of each deposit and adds to
	// its gains. The account page's deposits are this value too, for the
	// account it shows. Another account's are never shown as this one's, and
	// with none connected there are none.
	#earn = new Web3Value({
		label: 'fetch earn positions',
		read: readEarnPositions,
		of: () => (wallet.address ? [wallet.address] : null)
	});

	// Getters, not $deriveds: a page that reads one shows the deposits, which
	// a state object's $derived in between would hide from them (Web3Value)
	get earnPositions(): EarnPosition[] {
		return this.#earn.current ?? NO_POSITIONS;
	}

	/**
	 * Reading deposits with nothing to show yet, neither deposits nor a
	 * failure: a watched poll is not loading (the dashboard swaps its cards
	 * for a spinner), and a failure stays on screen while it is read again
	 */
	get earnLoading(): boolean {
		return this.#earn.loading && this.#earn.current === null && this.#earn.error === null;
	}

	get earnError(): Error | null {
		return this.#earn.error;
	}

	/** Read the connected account's deposits again, without waiting: the alert's Retry */
	refresh(): void {
		this.#earn.refresh();
	}

	/**
	 * Get earn position for a specific symbol
	 */
	getEarnPosition(symbol: CollateralSymbol): EarnPosition | undefined {
		return this.earnPositions.find((p) => p.symbol === symbol);
	}
}

// Export singleton instance
export const positions = new Positions();
