// The partner vaults with airdrop rewards, listed under the earn table; none
// when the list isn't configured. Create during component initialisation.

import { fetchAirdropVaults, isAirdropVaultsEnabled } from '#lib/internals/earn/airdropVaults.js';
import { AsyncValue } from '#lib/utils/reactive/asyncValue.svelte.js';

export function airdropVaultList() {
	return new AsyncValue(() => (isAirdropVaultsEnabled() ? () => fetchAirdropVaults() : null), {
		label: 'fetch airdrop vaults'
	});
}
