// The partner vaults with airdrop rewards, listed under the earn table; none
// when the list isn't configured. Create during component initialisation.

import { fetchAirdropVaults, isAirdropVaultsEnabled } from '#lib/internals/earn/airdropVaults.js';
import { derivedQuery } from '#lib/utils/reactive/web3Query.svelte.js';

export function airdropVaultList() {
	return derivedQuery(
		() =>
			isAirdropVaultsEnabled()
				? { key: ['airdropVaults'], read: () => fetchAirdropVaults() }
				: null,
		{ label: 'fetch airdrop vaults' }
	);
}
