<script lang="ts">
	import type { GovernancePeriod, GovernanceState } from '#lib/types/index.js';

	interface Props {
		governanceState: GovernanceState | null;
		// Voting or cutoff, from the state object's clock, so the label turns at day 6
		// without a refetch
		period: GovernancePeriod | null;
		// Unix seconds, from the state object's clock (it ticks once a block), so the
		// countdown moves between reads of the state. Past the epoch's end the
		// state object reads the next epoch by itself
		nowSec: number;
	}

	let { governanceState, period, nowSec }: Props = $props();

	// Format time remaining, computed live from the epoch end timestamp
	const timeRemaining = $derived.by(() => {
		if (!governanceState) return '';

		const seconds = Math.max(0, Number(governanceState.epochEnd) - nowSec);
		const days = Math.floor(seconds / 86400);
		const hours = Math.floor((seconds % 86400) / 3600);
		const minutes = Math.floor((seconds % 3600) / 60);

		if (days > 0) {
			return `${days}d ${hours}h`;
		} else if (hours > 0) {
			return `${hours}h ${minutes}m`;
		} else {
			// The clock moves once a block, so no seconds
			return minutes > 0 ? `${minutes}m` : '<1m';
		}
	});

	const periodLabel = $derived(period === 'cutoff' ? 'Voting Cutoff' : 'Voting Period');
</script>

{#if governanceState}
	<div class="epoch-timer">
		<div class="epoch-info">
			<span class="epoch-label">Epoch</span>
			<span class="epoch-number">{governanceState.epoch.toString()}</span>
		</div>
		<div class="timer-info">
			<span class="timer-label">{periodLabel}</span>
			<span class={['timer-value', { cutoff: period === 'cutoff' }]}>
				{timeRemaining}
			</span>
		</div>
	</div>
{:else}
	<div class="epoch-timer loading">
		<span>Loading governance state...</span>
	</div>
{/if}

<style>
	.epoch-timer {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.epoch-timer.loading {
		justify-content: center;
		color: var(--color-content-alt);
	}

	.epoch-info,
	.timer-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.epoch-label,
	.timer-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.epoch-number {
		font-size: var(--text-2xl);
		font-weight: var(--weight-bold);
	}

	.timer-value {
		font-size: var(--text-xl);
		font-weight: var(--weight-semibold);
		color: var(--color-success-text);
	}

	.timer-value.cutoff {
		color: var(--color-warning-text);
	}
</style>
