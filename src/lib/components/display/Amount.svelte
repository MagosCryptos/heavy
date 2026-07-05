<script lang="ts">
	interface Props {
		value: number | string;
		decimals?: number;
		prefix?: string;
		suffix?: string;
		compact?: boolean;
		size?: 'sm' | 'md' | 'lg';
	}

	let {
		value,
		decimals = 2,
		prefix = '',
		suffix = '',
		compact = false,
		size = 'md'
	}: Props = $props();

	const numValue = $derived(typeof value === 'string' ? parseFloat(value) : value);

	const formattedValue = $derived.by(() => {
		if (isNaN(numValue)) return '—';

		if (compact) {
			// Compare on magnitude so large negatives compact too, and honor the
			// `decimals` prop rather than a hardcoded 2.
			const abs = Math.abs(numValue);
			if (abs >= 1_000_000_000) {
				return (numValue / 1_000_000_000).toFixed(decimals) + 'B';
			}
			if (abs >= 1_000_000) {
				return (numValue / 1_000_000).toFixed(decimals) + 'M';
			}
			if (abs >= 1_000) {
				return (numValue / 1_000).toFixed(decimals) + 'K';
			}
		}

		return numValue.toLocaleString('en-US', {
			minimumFractionDigits: decimals,
			maximumFractionDigits: decimals
		});
	});
</script>

<span class="amount {size}">
	{#if prefix}<span class="prefix">{prefix}</span>{/if}
	<span class="value">{formattedValue}</span>
	{#if suffix}<span class="suffix">{suffix}</span>{/if}
</span>

<style>
	.amount {
		display: inline-flex;
		align-items: baseline;
		gap: 0.2em;
		font-variant-numeric: tabular-nums;
	}

	.sm {
		font-size: var(--text-sm);
	}

	.md {
		font-size: var(--text-base);
	}

	.lg {
		font-size: var(--text-lg);
	}

	.value {
		font-weight: var(--weight-medium);
	}

	.prefix,
	.suffix {
		color: var(--color-content-alt);
	}
</style>
