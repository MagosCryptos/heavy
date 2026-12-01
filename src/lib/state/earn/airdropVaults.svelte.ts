// The partner vaults with airdrop rewards, listed under the earn table; none
// when the list isn't configured. Create during component initialisation.

import {
	fetchAirdropVaults,
	isAirdropVaultsEnabled,
	type AirdropVault
} from '#lib/internals/earn/airdropVaults.js';
import { Web3Value } from '#lib/web3state/index.js';

/** The partner vaults, from the list configured */
function readAirdropVaults() {
	return fetchAirdropVaults();
}

export function valueOfAirdropVaultList(): Web3Value<AirdropVault[]> {
	return new Web3Value({
		label: 'fetch airdrop vaults',
		read: readAirdropVaults,
		of: () => (isAirdropVaultsEnabled() ? [] : null),
		// A list an API serves: as the page comes to show it, and after no
		// transaction, since none changes it
		every: Infinity,
		invalidatedBy: []
	});
}
