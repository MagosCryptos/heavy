<script lang="ts">
	import type { Snippet } from 'svelte';

	// One figure a change moves, as "before → after", the before dimmed.
	// Without a before (a fee the change charges, say) only the value shows.
	// (Upstream ValueUpdate.)
	interface Props {
		label: string;
		/** Explains the label on hover */
		title?: string;
		before?: Snippet;
		after: Snippet;
	}

	let { label, title, before, after }: Props = $props();
</script>

<div class="value-update">
	<span class="label" {title}>{label}</span>
	<span class="values">
		{#if before}
			<span class="before">{@render before()}</span>
		{/if}
		<!-- The arrow stays with the value it points to, so a narrow row wraps
		     before it rather than leaving it at the end of a line -->
		<span class="to-after">
			{#if before}
				<span class="arrow" aria-hidden="true">→</span>
				<span class="visually-hidden">to</span>
			{/if}
			<span class="after">{@render after()}</span>
		</span>
	</span>
</div>

<style>
	.value-update {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: var(--space-4) var(--space-16);
	}

	.label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.values {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-8);
		min-width: 0;
		font-variant-numeric: tabular-nums;
	}

	.before {
		color: var(--color-content-alt);
	}

	.to-after {
		display: inline-flex;
		align-items: center;
		gap: var(--space-8);
	}

	.arrow {
		color: var(--color-content-alt);
	}

	.after {
		font-weight: var(--weight-semibold);
	}
</style>
