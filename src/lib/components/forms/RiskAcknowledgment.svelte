<script lang="ts">
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import Alert from '#lib/components/ui/Alert.svelte';
	import type { LoanStatus } from '#lib/utils/risk.js';

	type Props = {
		status: LoanStatus;
		acknowledged?: boolean;
		onchange?: (acknowledged: boolean) => void;
	};

	let { status, acknowledged = $bindable(false), onchange }: Props = $props();

	const showWarning = $derived(status === 'at-risk');
	const showError = $derived(status === 'liquidatable' || status === 'underwater');

	// When the position is no longer at-risk the checkbox unmounts but the
	// bindable stays true; reset it so a position that later re-enters at-risk
	// doesn't render pre-acknowledged (and the parent gate can't read a stale true).
	$effect(() => {
		if (!showWarning && acknowledged) acknowledged = false;
	});
</script>

{#if showWarning}
	<div class="risk-acknowledgment">
		<Alert variant="warning" title="At-Risk Position">
			<p>
				Your position is approaching the liquidation threshold. If the collateral price drops
				further, your position may be liquidated.
			</p>
		</Alert>
		<div class="acknowledgment">
			<Checkbox
				bind:checked={acknowledged}
				label="I understand the liquidation risk and want to proceed"
				{onchange}
			/>
		</div>
	</div>
{:else if showError}
	<div class="risk-acknowledgment">
		<Alert
			variant="error"
			title={status === 'liquidatable' ? 'Liquidation Risk' : 'Underwater Position'}
		>
			{#if status === 'liquidatable'}
				<p>
					This position exceeds the maximum LTV and is at immediate risk of liquidation. Consider
					adding collateral or repaying debt.
				</p>
			{:else}
				<p>
					This position is underwater - the debt exceeds the collateral value. The position cannot
					be created or modified in this state.
				</p>
			{/if}
		</Alert>
	</div>
{/if}

<style>
	.risk-acknowledgment {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.acknowledgment {
		padding: var(--space-12);
		background: var(--color-surface);
		border-radius: var(--radius-md);
		border: 1px solid var(--color-warning);
	}

	.risk-acknowledgment :global(p) {
		margin: 0;
		font-size: var(--text-sm);
		line-height: 1.5;
	}
</style>
