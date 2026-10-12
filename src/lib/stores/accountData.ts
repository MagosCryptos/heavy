// What the stores hold for one account, dropped when another takes over

import { wallet } from './wallet.svelte';
import { troves } from './troves.svelte';
import { positions } from './positions.svelte';
import { sbold } from './sbold.svelte';
import { governance } from './governance.svelte';
import { legacy } from './legacy.svelte';

/**
 * Drop everything the stores hold for the connected account: loans,
 * stability-pool deposits, the sBOLD position, governance state and V2-Legacy
 * positions. Pages
 * fetch the new account's data themselves, and show nothing until it
 * arrives rather than the previous account's.
 */
export function clearAccountData(): void {
	troves.clear();
	positions.clear();
	sbold.clearPosition();
	governance.resetUserState();
	legacy.clear();
}

/**
 * Clear the account data whenever the account changes or disconnects.
 * Returns the unsubscribe function.
 */
export function watchAccountData(): () => void {
	return wallet.onAccountChange(clearAccountData);
}
