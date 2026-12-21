<script lang="ts">
	import type { Address } from '#lib/types/index.js';
	import { getAddressExplorerUrl } from '#lib/state/deployment/explorer.js';
	import { shortAddress } from '#lib/utils/format.js';

	// Beside a name that anyone could have given it (a token's own symbol(), a
	// list from a service), the address says which contract it really is
	let { address }: { address: Address } = $props();
</script>

<a
	class="address-link"
	href={getAddressExplorerUrl(address)}
	target="_blank"
	rel="noopener noreferrer"
	title={address}
>
	{shortAddress(address)}
</a>

<style>
	.address-link {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}
</style>
