// What the stores hold for one account, dropped when another takes over

import { wallet } from './wallet.svelte.js';
import { clearAccountStores } from './accountStores.js';

/**
 * Drop everything the stores hold for the connected account whenever it
 * changes or disconnects: loans, stability-pool deposits, the sBOLD position,
 * governance state and V2-Legacy positions (every store registered with
 * `registerAccountStore`). Pages fetch the new account's data themselves, and
 * show nothing until it arrives rather than the previous account's. Returns
 * the unsubscribe function.
 */
export function watchAccountData(): () => void {
	return wallet.onAccountChange(clearAccountStores);
}
