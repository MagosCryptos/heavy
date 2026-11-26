// The partner vaults with airdrop rewards, listed under the earn table; none
// when the list isn't configured. Create during component initialisation.

import { fetchAirdropVaults, isAirdropVaultsEnabled } from '#lib/internals/earn/airdropVaults.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';

export function airdropVaultList() {
	return new DerivedResource(() => (isAirdropVaultsEnabled() ? () => fetchAirdropVaults() : null), {
		label: 'fetch airdrop vaults'
	});
}
