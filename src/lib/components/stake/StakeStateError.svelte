<script lang="ts">
	import { Alert, Button } from '#lib/components/ui/index.js';
	import { governance, wallet } from '#lib/stores/index.js';
	import type { Address } from '#lib/types/index.js';

	// Shown when the connected account's stake couldn't be read
	// (governance.userStateError). What is sized from it (a stake, an unstake,
	// the votes) waits, and this is the only way to ask again short of
	// reloading.
</script>

{#if governance.userStateError}
	<Alert variant="error" title="Stake unavailable">
		<p>Couldn’t load your staked LQTY.</p>
		<Button
			variant="secondary"
			size="sm"
			onclick={() => wallet.address && governance.refreshUserState(wallet.address as Address)}
		>
			Retry
		</Button>
	</Alert>
{/if}

<style>
	p {
		margin-bottom: var(--space-12);
	}
</style>
