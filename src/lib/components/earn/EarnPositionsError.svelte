<script lang="ts">
	import { Alert, Button } from '#lib/components/ui/index.js';
	import { positions, wallet } from '#lib/stores/index.js';

	// Shown when the connected account's stability pool deposits couldn't be
	// read (positions.earnError). The figures that depend on them are "—" or
	// the last ones read, and the pages have no other way to say so or to ask
	// again.
</script>

{#if wallet.isConnected && positions.earnError}
	<div class="notice">
		<Alert variant="error" title="Couldn’t load your stability pool deposits">
			<p>Your deposits and rewards may be missing or out of date.</p>
			<Button variant="secondary" size="sm" onclick={() => positions.fetchEarnPositions()}>
				Retry
			</Button>
		</Alert>
	</div>
{/if}

<style>
	.notice {
		margin-bottom: var(--space-24);
	}

	p {
		margin-bottom: var(--space-12);
	}
</style>
