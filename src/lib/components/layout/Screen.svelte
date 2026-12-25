<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Theme } from '../ui/theme.js';

	interface Props {
		/** The page's colour theme: its operation's, or `main` */
		theme: Theme;
		/**
		 * How wide the page's column is: a form, a column of text or cards, a
		 * wider page, or the whole content width. The heading and the content
		 * share it, centred, so no page limits or centres a container itself
		 */
		width?: 'form' | 'column' | 'wide' | 'full';
		title?: string;
		/** The browser tab's title, when the heading alone doesn't tell the pages apart */
		documentTitle?: string;
		subtitle?: string;
		children: Snippet;
	}

	let {
		theme,
		width = 'full',
		title = '',
		documentTitle = '',
		subtitle = '',
		children
	}: Props = $props();

	// Every page names its tab, history entry and bookmark by its heading
	const tabTitle = $derived([documentTitle || title, 'MagosCryptos'].filter(Boolean).join(' - '));

	// The page's theme is the document's: the top bar, the page and whatever a
	// component draws take their colours from it. Nothing takes it off again,
	// since the next page's Screen names its own, in whichever order the two
	// are made and destroyed. The browser's own chrome follows the stage
	$effect(() => {
		const root = document.documentElement;
		root.dataset.theme = theme;
		const stage = getComputedStyle(root).getPropertyValue('--color-stage').trim();
		const meta = document.querySelector('meta[name="theme-color"]');
		if (stage && meta) meta.setAttribute('content', stage);
	});
</script>

<svelte:head>
	<title>{tabTitle}</title>
</svelte:head>

<main class="screen {width}" id="main-content" tabindex="-1">
	{#if title}
		<div class="stage" data-stage>
			<div class="header">
				<h1 class="title">{title}</h1>
				{#if subtitle}
					<p class="subtitle">{subtitle}</p>
				{/if}
			</div>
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
		/* The column's width, its padding on both sides included */
		--column: var(--content-max-width);
	}

	.screen.form {
		--column: calc(var(--measure-form) + 2 * var(--space-24));
	}

	.screen.column {
		--column: calc(var(--measure-column) + 2 * var(--space-24));
	}

	.screen.wide {
		--column: calc(var(--measure-wide) + 2 * var(--space-24));
	}

	/* The page opens on its theme's colour, edge to edge, as one piece with
	   the top bar above it */
	.stage {
		border-bottom: 1px solid var(--color-stage-raised);
		transition:
			background-color var(--transition-slow),
			color var(--transition-slow),
			border-color var(--transition-slow);
	}

	.header {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		max-width: var(--column);
		margin: 0 auto;
		padding: var(--space-32) var(--space-24) var(--space-48);
	}

	.title {
		font-size: clamp(var(--text-3xl), 4vw, 2.75rem);
		font-weight: var(--weight-bold);
		letter-spacing: -0.02em;
		text-wrap: balance;
		margin: 0;
	}

	.subtitle {
		max-width: 60ch;
		font-size: var(--text-lg);
		color: var(--color-stage-content-alt);
		margin: 0;
	}

	.content {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: var(--column);
		margin: 0 auto;
		/* The app footer below keeps the page clear of the mobile bottom bar */
		padding: var(--space-32) var(--space-24);
	}

	@media (max-width: 640px) {
		.header {
			padding: var(--space-24) var(--space-24) var(--space-32);
		}

		.subtitle {
			font-size: var(--text-base);
		}
	}
</style>
