<script lang="ts">
	import type { Snippet } from 'svelte';

	// A titled box of ValueUpdate rows: what a change does to a position.
	// (Upstream UpdateBox.)
	interface Props {
		title?: string;
		children: Snippet;
	}

	let { title, children }: Props = $props();
</script>

<div class="update-box">
	{#if title}<h3 class="title">{title}</h3>{/if}
	<div class="rows">{@render children()}</div>
</div>

<style>
	.update-box {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}
</style>
