// The partner vaults with airdrop rewards, listed under the earn table; none
// when the list isn't configured. Create during component initialisation.

import { fetchAirdropVaults, isAirdropVaultsEnabled } from '#lib/internals/earn/airdropVaults.js';
import { Web3Value } from '#lib/query/index.js';

export function airdropVaultList() {
	return new Web3Value({
		label: 'fetch airdrop vaults',
		retry: true,
		source: () =>
			isAirdropVaultsEnabled() ? { key: ['airdropVaults'], read: () => fetchAirdropVaults() } : null
	});
}
