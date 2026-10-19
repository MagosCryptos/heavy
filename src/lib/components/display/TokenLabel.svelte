<script lang="ts">
	import type { Address } from '#lib/types/index.js';
	import { getAddressExplorerUrl } from '#lib/web3/explorer.js';
	import { shortAddress } from '#lib/utils/format.js';

	// A token named by its own symbol() alone can pass for another: anyone
	// can deploy a token whose symbol reads "USDC". The address, linked to the
	// explorer, says which token it really is.
	interface Props {
		symbol?: string | undefined;
		address?: Address | undefined;
	}

	let { symbol, address }: Props = $props();
</script>

<span class="token-label">
	<span class="token-symbol">{symbol ?? 'Unknown token'}</span>
	{#if address}
		<a
			class="token-address"
			href={getAddressExplorerUrl(address)}
			target="_blank"
			rel="noopener noreferrer"
			title={address}>{shortAddress(address)}</a
		>
	{/if}
</span>

<style>
	.token-label {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-4);
	}

	.token-address {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}
</style>
