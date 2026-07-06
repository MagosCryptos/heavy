<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		text: string;
		position?: 'top' | 'bottom' | 'left' | 'right';
		children: Snippet;
	}

	let {
		text,
		position = 'top',
		children
	}: Props = $props();

	let visible = $state(false);

	const tooltipId = $props.id();
</script>

<!--
	Focusable so keyboard users can reveal the tooltip, and using the bubbling
	focusin/focusout so focus on a focusable child (e.g. an icon button) counts
	too. aria-describedby links the trigger to the tooltip text.
-->
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex (intentional: focusable tooltip trigger) -->
<div
	class="tooltip-wrapper"
	tabindex="0"
	aria-describedby={visible && text ? tooltipId : undefined}
	onmouseenter={() => visible = true}
	onmouseleave={() => visible = false}
	onfocusin={() => visible = true}
	onfocusout={() => visible = false}
	onkeydown={(e) => { if (e.key === 'Escape') visible = false; }}
>
	{@render children()}
	{#if visible && text}
		<div id={tooltipId} class="tooltip {position}" role="tooltip">
			{text}
		</div>
	{/if}
</div>

<style>
	.tooltip-wrapper {
		position: relative;
		display: inline-block;
	}

	.tooltip {
		position: absolute;
		padding: var(--space-8) var(--space-12);
		font-size: var(--text-sm);
		color: white;
		background-color: var(--color-content);
		border-radius: var(--radius-sm);
		white-space: nowrap;
		z-index: var(--z-tooltip);
		pointer-events: none;
	}

	.tooltip::after {
		content: '';
		position: absolute;
		border: 6px solid transparent;
	}

	.top {
		bottom: 100%;
		left: 50%;
		transform: translateX(-50%);
		margin-bottom: var(--space-8);
	}

	.top::after {
		top: 100%;
		left: 50%;
		transform: translateX(-50%);
		border-top-color: var(--color-content);
	}

	.bottom {
		top: 100%;
		left: 50%;
		transform: translateX(-50%);
		margin-top: var(--space-8);
	}

	.bottom::after {
		bottom: 100%;
		left: 50%;
		transform: translateX(-50%);
		border-bottom-color: var(--color-content);
	}

	.left {
		right: 100%;
		top: 50%;
		transform: translateY(-50%);
		margin-right: var(--space-8);
	}

	.left::after {
		left: 100%;
		top: 50%;
		transform: translateY(-50%);
		border-left-color: var(--color-content);
	}

	.right {
		left: 100%;
		top: 50%;
		transform: translateY(-50%);
		margin-left: var(--space-8);
	}

	.right::after {
		right: 100%;
		top: 50%;
		transform: translateY(-50%);
		border-right-color: var(--color-content);
	}
</style>
