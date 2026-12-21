<script lang="ts">
	import { formatAmountParts, formatFullAmount } from '#lib/utils/format.js';

	interface Props {
		/**
		 * A bigint is formatted exactly, from `units` decimals (18 for tokens);
		 * pass it raw rather than converting it first. null shows "—", and so do
		 * units of null: a token whose decimals couldn't be read.
		 */
		value: bigint | number | null | undefined;
		units?: number | null;
		decimals?: number;
		/** "down" for what an account holds or may take at most, "up" for what it needs; default nearest */
		rounding?: 'down' | 'up';
		prefix?: string;
		suffix?: string;
		size?: 'sm' | 'md' | 'lg';
	}

	let {
		value,
		units = 18,
		decimals = 2,
		rounding,
		prefix = '',
		suffix = '',
		size = 'md'
	}: Props = $props();

	const parts = $derived(
		value === null || value === undefined || units === null
			? null
			: formatAmountParts(value, { decimals, units, rounding })
	);
	// A positive value that rounds to zero reads "<0.01" (or "<$0.01")
	const shownPrefix = $derived(parts?.dust && prefix ? `<${prefix}` : prefix);
	const shownValue = $derived(
		parts === null ? '—' : parts.dust && !prefix ? `<${parts.text}` : parts.text
	);
	// Every digit of a bigint, for the hover
	const title = $derived(
		typeof value === 'bigint' && units !== null
			? `${prefix}${formatFullAmount(value, units)}${suffix}`
			: undefined
	);
</script>

<span class="amount {size}" {title}>
	{#if parts === null}
		<span class="value">—</span>
	{:else}
		{#if shownPrefix}<span class="prefix">{shownPrefix}</span>{/if}
		<span class="value">{shownValue}</span>
		{#if suffix}<span class="suffix">{suffix}</span>{/if}
	{/if}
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
