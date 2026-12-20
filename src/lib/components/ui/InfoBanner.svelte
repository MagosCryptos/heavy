<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		show: boolean;
		icon?: Snippet;
		message: Snippet;
		linkLabel?: string;
		/** Shown instead of the message and linkLabel on narrow screens, on one line */
		linkLabelMobile?: string;
		linkHref?: string;
		/** false for a link within the app, which opens in place */
		linkExternal?: boolean;
		/** A button after the message, for an action in the app */
		actionLabel?: string;
		onAction?: () => void;
		variant?: 'warning' | 'error' | 'info' | 'success';
		/** Shows a close button that calls this */
		onDismiss?: () => void;
	}

	let {
		show,
		icon,
		message,
		linkLabel,
		linkLabelMobile,
		linkHref,
		linkExternal = true,
		actionLabel,
		onAction,
		variant = 'warning',
		onDismiss
	}: Props = $props();
</script>

{#if show}
	<div
		class={[
			'info-banner',
			{
				warning: variant === 'warning',
				error: variant === 'error',
				info: variant === 'info',
				success: variant === 'success',
				compact: !!(linkLabelMobile && linkLabel && linkHref)
			}
		]}
		role={variant === 'error' ? 'alert' : 'status'}
		aria-live={variant === 'error' ? 'assertive' : 'polite'}
	>
		{#if icon}
			<span class="icon">
				{@render icon()}
			</span>
		{/if}
		<span class="message">
			{@render message()}
		</span>
		{#if linkLabel && linkHref}
			<a
				href={linkHref}
				target={linkExternal ? '_blank' : undefined}
				rel={linkExternal ? 'noopener noreferrer' : undefined}
				class="link"
			>
				{#if linkLabelMobile}
					<span class="link-label">{linkLabel}</span>
					<span class="link-label-mobile">{linkLabelMobile}</span>
				{:else}
					{linkLabel}
				{/if}
			</a>
		{/if}
		{#if actionLabel && onAction}
			<button type="button" class="link action" onclick={onAction}>{actionLabel}</button>
		{/if}
		{#if onDismiss}
			<button type="button" class="dismiss" aria-label="Dismiss" onclick={onDismiss}>×</button>
		{/if}
	</div>
{/if}

<style>
	.info-banner {
		display: flex;
		align-items: center;
		gap: var(--space-12);
		padding: var(--space-12) var(--space-16);
		font-size: var(--text-sm);
		border-radius: var(--radius-md);
	}

	.info-banner.warning {
		background-color: var(--color-warning-bg);
		color: var(--color-content);
	}

	.info-banner.warning .icon {
		color: var(--color-warning-text);
	}

	.info-banner.error {
		background-color: var(--color-negative-bg);
		color: var(--color-content);
	}

	.info-banner.error .icon {
		color: var(--color-negative-text);
	}

	.info-banner.info {
		background-color: var(--color-info-bg);
		color: var(--color-content);
	}

	.info-banner.info .icon {
		color: var(--color-info-text);
	}

	.info-banner.success {
		background-color: var(--color-positive-surface);
		color: var(--color-content);
	}

	.info-banner.success .icon {
		color: var(--color-positive-text);
	}

	.icon {
		display: flex;
		align-items: center;
		flex-shrink: 0;
	}

	.message {
		flex: 1;
	}

	.link {
		flex-shrink: 0;
		font-weight: var(--weight-medium);
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.link:hover {
		opacity: 0.8;
	}

	.action {
		padding: 0;
		font: inherit;
		font-weight: var(--weight-medium);
		color: inherit;
		background: none;
		border: none;
		cursor: pointer;
	}

	.link-label-mobile {
		display: none;
	}

	@media (max-width: 640px) {
		.compact .message,
		.compact .link-label {
			display: none;
		}

		.compact .link-label-mobile {
			display: inline;
			white-space: nowrap;
		}
	}

	.dismiss {
		flex-shrink: 0;
		padding: 0 var(--space-4);
		font-size: var(--text-lg);
		line-height: 1;
		color: inherit;
		background: none;
		border: none;
		cursor: pointer;
	}

	.dismiss:hover {
		opacity: 0.8;
	}
</style>
