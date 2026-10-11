<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import { Button } from '#lib/components/ui/index.js';
</script>

<Screen title="Legacy Positions" subtitle="The earlier Liquity V2 deployment">
	<div class="legacy-container">
		<div class="empty-state">
			<!-- Nothing is read yet, so never claim there is nothing to manage -->
			<p>
				Positions on the earlier Liquity V2 deployment (its loans, Stability Pool deposits and
				staked LQTY) can't be managed here yet.
			</p>
			<p class="hint">This page doesn't check whether this wallet has any.</p>
			<Button variant="primary" onclick={() => goto(resolve('/'))}>Go to Dashboard</Button>
		</div>
	</div>
</Screen>

<style>
	.legacy-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-32);
		max-width: 640px;
	}

	.empty-state {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-16);
		padding: var(--space-48);
		background-color: var(--color-surface);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius-lg);
		text-align: center;
	}

	.empty-state p {
		color: var(--color-content-alt);
		margin: 0;
	}

	.empty-state .hint {
		font-size: var(--text-sm);
	}
</style>
