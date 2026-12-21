<script lang="ts">
	import TokenIcon from '../ui/TokenIcon.svelte';
	import Amount from './Amount.svelte';

	interface Props {
		/** A raw bigint (18 decimals) is formatted exactly, to four places; see Amount */
		value: bigint | number | null | undefined;
		/** As Amount takes it: "down" for what an account holds */
		rounding?: 'down' | 'up';
		symbol: string;
		showIcon?: boolean;
		size?: 'sm' | 'md' | 'lg';
	}

	let { value, rounding, symbol, showIcon = true, size = 'md' }: Props = $props();

	const iconSize = $derived(size === 'lg' ? 'md' : 'sm');
</script>

<div class="token-amount {size}">
	<div class="main">
		{#if showIcon}
			<TokenIcon {symbol} size={iconSize} />
		{/if}
		<Amount {value} {rounding} decimals={4} {size} />
		<span class="symbol">{symbol}</span>
	</div>
</div>

<style>
	.token-amount {
		display: inline-flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.main {
		display: inline-flex;
		align-items: center;
		gap: var(--space-8);
	}

	.symbol {
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
	}

	.sm .symbol {
		font-size: var(--text-sm);
	}

	.md .symbol {
		font-size: var(--text-base);
	}

	.lg .symbol {
		font-size: var(--text-lg);
	}
</style>
