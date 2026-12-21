<script lang="ts">
	import type { Address } from '#lib/types/index.js';
	import AddressLink from './AddressLink.svelte';

	// A token named by its own symbol() alone can pass for another: anyone
	// can deploy a token whose symbol reads "USDC"
	interface Props {
		symbol?: string;
		address?: Address;
	}

	let { symbol, address }: Props = $props();
</script>

<span class="token-label">
	<span class="token-symbol">{symbol ?? 'Unknown token'}</span>
	{#if address}<AddressLink {address} />{/if}
</span>

<style>
	.token-label {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-4);
	}
</style>
