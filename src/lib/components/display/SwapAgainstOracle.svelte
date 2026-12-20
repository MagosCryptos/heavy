<script lang="ts">
	import Amount from './Amount.svelte';

	interface Props {
		/**
		 * The share of the collateral's oracle value a leverage swap gives up, as a
		 * 1e18 fraction: negative when the swap does better than the oracle. null
		 * shows "—".
		 */
		loss: bigint | null | undefined;
	}

	let { loss }: Props = $props();

	const better = $derived(loss !== null && loss !== undefined && loss < 0n);
</script>

<Amount
	value={loss === null || loss === undefined ? null : better ? -loss : loss}
	units={16}
	decimals={2}
	suffix={better ? '% better' : '% worse'}
/>
