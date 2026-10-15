<script lang="ts">
	import { prices } from '#lib/stores/index.js';
	import type { CollateralSymbol } from '#lib/types/index.js';

	// Says so under a figure that depends on a collateral's price when that
	// price isn't the oracle's current one: the lastGoodPrice fallback, or a
	// price kept after a failed read (prices.stale). Nothing for a fresh one.
	let { symbol }: { symbol: CollateralSymbol } = $props();
</script>

{#if prices.isStale(symbol)}
	<span
		class="stale-price"
		title="The oracle couldn't be read. This is the last price the protocol recorded."
	>
		last recorded
	</span>
{/if}

<style>
	.stale-price {
		display: block;
		font-size: var(--text-xs);
		color: var(--color-warning-text);
		white-space: nowrap;
	}
</style>
