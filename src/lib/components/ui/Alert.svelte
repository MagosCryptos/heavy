<script lang="ts">
	import type { Snippet } from 'svelte';

	type AlertVariant = 'info' | 'warning' | 'error' | 'success';

	type Props = {
		variant?: AlertVariant;
		title?: string;
		children: Snippet;
	};

	let { variant = 'info', title = '', children }: Props = $props();
</script>

<!-- An error interrupts (role="alert"); the others are announced politely -->
<div class="alert {variant}" role={variant === 'error' ? 'alert' : 'status'}>
	{#if title}
		<strong class="alert-title">{title}</strong>
	{/if}
	<div class="alert-content">
		{@render children()}
	</div>
</div>

<style>
	.alert {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-16);
		border-radius: var(--radius-md);
		font-size: var(--text-sm);
	}

	.alert-title {
		font-weight: var(--weight-semibold);
	}

	.alert-content {
		line-height: 1.5;
		/* What it says can quote a hash or an address */
		overflow-wrap: anywhere;
	}

	.alert-content :global(ul) {
		margin: var(--space-8) 0 0 0;
		padding-left: var(--space-16);
	}

	.alert-content :global(li) {
		margin-bottom: var(--space-4);
	}

	.alert-content :global(li:last-child) {
		margin-bottom: 0;
	}

	/* Info variant */
	.alert.info {
		background-color: var(--color-info-surface);
		border: 1px solid var(--color-info);
		color: var(--color-content);
	}

	.alert.info .alert-title {
		color: var(--color-info-text);
	}

	/* Warning variant */
	.alert.warning {
		background-color: var(--color-warning-surface);
		border: 1px solid var(--color-warning);
		color: var(--color-content);
	}

	.alert.warning .alert-title {
		color: var(--color-warning-text);
	}

	/* Error variant */
	.alert.error {
		background-color: var(--color-error-surface);
		border: 1px solid var(--color-error);
		color: var(--color-content);
	}

	.alert.error .alert-title {
		color: var(--color-error-text);
	}

	/* Success variant */
	.alert.success {
		background-color: var(--color-success-surface);
		border: 1px solid var(--color-success);
		color: var(--color-content);
	}

	.alert.success .alert-title {
		color: var(--color-success-text);
	}
</style>
