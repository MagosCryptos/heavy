<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		variant?: 'primary' | 'secondary' | 'tertiary' | 'negative';
		size?: 'sm' | 'md' | 'lg';
		disabled?: boolean;
		type?: 'button' | 'submit' | 'reset';
		/** For a toggle: whether it is on (aria-pressed). Leave unset on a plain button */
		pressed?: boolean;
		onclick?: (event: MouseEvent) => void;
		children: Snippet;
	}

	let {
		variant = 'primary',
		size = 'md',
		disabled = false,
		type = 'button',
		pressed,
		onclick,
		children
	}: Props = $props();
</script>

<button class="button {variant} {size}" {type} {disabled} aria-pressed={pressed} {onclick}>
	{@render children()}
</button>

<style>
	.button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-8);
		font-weight: var(--weight-medium);
		border-radius: var(--radius-md);
		transition:
			background-color var(--transition-fast),
			color var(--transition-fast);
		cursor: pointer;
		white-space: nowrap;
	}

	.button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	/* Sizes */
	.sm {
		padding: var(--space-4) var(--space-12);
		font-size: var(--text-sm);
		height: 32px;
	}

	.md {
		padding: var(--space-8) var(--space-16);
		font-size: var(--text-base);
		height: 40px;
	}

	.lg {
		padding: var(--space-12) var(--space-24);
		font-size: var(--text-lg);
		height: 48px;
	}

	/* Variants */
	/* The theme's action: on a page its operation's colour, on the stage the
	   stage inverted (variables.css) */
	.primary {
		background-color: var(--color-accent);
		color: var(--color-accent-content);
	}

	.primary:hover:not(:disabled) {
		background-color: var(--color-accent-hover);
	}

	.primary:active:not(:disabled) {
		background-color: var(--color-accent-active);
	}

	.secondary {
		background-color: var(--color-surface-secondary);
		color: var(--color-content);
	}

	.secondary:hover:not(:disabled) {
		background-color: var(--color-surface-tertiary);
	}

	/* Reads as a link does: the text's colour, underlined in the theme's tone */
	.tertiary {
		background-color: transparent;
		color: var(--color-content);
		text-decoration: underline;
		text-decoration-color: var(--color-accent-line);
		text-underline-offset: 0.2em;
	}

	.tertiary:hover:not(:disabled) {
		background-color: var(--color-surface-secondary);
	}

	.negative {
		background-color: var(--color-negative-text);
		color: var(--color-on-fill);
	}

	.negative:hover:not(:disabled) {
		filter: brightness(0.9);
	}
</style>
