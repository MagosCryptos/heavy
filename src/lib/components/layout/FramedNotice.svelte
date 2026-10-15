<script lang="ts">
	// Shown instead of the app when it runs inside another site's frame
	const href = window.location.href;
</script>

<svelte:head>
	<title>MagosCryptos - Liquity V2</title>
</svelte:head>

<main class="framed-notice">
	<h1>MagosCryptos can't run inside another site</h1>
	<p>To keep your wallet safe, it only works in its own tab.</p>
	<a {href} target="_blank" rel="noopener noreferrer">Open MagosCryptos in a new tab</a>
</main>

<style>
	.framed-notice {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-12);
		min-height: 100vh;
		padding: var(--space-24) var(--space-16);
		text-align: center;
		background-color: var(--color-surface-secondary);
	}

	h1 {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	p {
		margin: 0;
		color: var(--color-content-alt);
	}

	a {
		font-weight: var(--weight-medium);
		text-decoration: underline;
		text-underline-offset: 2px;
	}
</style>
