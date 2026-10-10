<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { Button } from '#lib/components/ui/index.js';
	import { goto } from '$app/navigation';

	const notFound = $derived(page.status === 404);
</script>

<svelte:head>
	<title>{notFound ? 'Page not found' : 'Something went wrong'} - MagosCryptos</title>
</svelte:head>

<Screen title={notFound ? 'Page not found' : 'Something went wrong'}>
	<div class="error-state">
		{#if notFound}
			<p>There's no page at this address.</p>
		{:else}
			<p>{page.error?.message ?? 'The page failed to load.'}</p>
		{/if}
		<Button variant="primary" onclick={() => goto(resolve('/'))}>Go to the dashboard</Button>
	</div>
</Screen>

<style>
	.error-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-16);
		padding: var(--space-48) var(--space-24);
		color: var(--color-content-alt);
		text-align: center;
	}
</style>
