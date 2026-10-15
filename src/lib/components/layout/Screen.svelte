<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title?: string;
		/** The browser tab's title, when the heading alone doesn't tell the pages apart */
		documentTitle?: string;
		subtitle?: string;
		children: Snippet;
		actions?: Snippet;
	}

	let { title = '', documentTitle = '', subtitle = '', children, actions }: Props = $props();

	// Every page names its tab, history entry and bookmark by its heading
	const tabTitle = $derived([documentTitle || title, 'MagosCryptos'].filter(Boolean).join(' - '));
</script>

<svelte:head>
	<title>{tabTitle}</title>
</svelte:head>

<main class="screen" id="main-content" tabindex="-1">
	{#if title || actions}
		<div class="header">
			<div class="titles">
				{#if title}
					<h1 class="title">{title}</h1>
				{/if}
				{#if subtitle}
					<p class="subtitle">{subtitle}</p>
				{/if}
			</div>
			{#if actions}
				<div class="actions">
					{@render actions()}
				</div>
			{/if}
		</div>
	{/if}
	<div class="content">
		{@render children()}
	</div>
</main>

<style>
	/* Focused by the skip link; not a control, so no ring */
	.screen:focus {
		outline: none;
	}

	.screen {
		width: 100%;
		max-width: var(--content-max-width);
		margin: 0 auto;
		/* The app footer below keeps the page clear of the mobile bottom bar */
		padding: var(--space-32) var(--space-24);
	}

	.header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-16);
		margin-bottom: var(--space-32);
	}

	.titles {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.title {
		font-size: var(--text-3xl);
		font-weight: var(--weight-bold);
		margin: 0;
	}

	.subtitle {
		font-size: var(--text-base);
		color: var(--color-content-alt);
		margin: 0;
	}

	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}
</style>
