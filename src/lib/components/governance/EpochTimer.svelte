<script lang="ts">
	import type { GovernancePeriod, GovernanceState } from '#lib/types/index.js';

	interface Props {
		governanceState: GovernanceState | null;
		// Voting or cutoff, null until it is known
		period: GovernancePeriod | null;
		// The chain's time, in Unix seconds, which moves once a block. Past the
		// epoch's end the state object reads the next epoch by itself
		blockTime: bigint | null;
	}

	let { governanceState, period, blockTime }: Props = $props();

	/** What is left until `end`, in days and hours, hours and minutes, or the last minutes */
	function timeLeft(end: bigint, now: bigint): string {
		const seconds = Math.max(0, Number(end - now));
		const days = Math.floor(seconds / 86400);
		const hours = Math.floor((seconds % 86400) / 3600);
		const minutes = Math.floor((seconds % 3600) / 60);

		if (days > 0) return `${days}d ${hours}h`;
		if (hours > 0) return `${hours}h ${minutes}m`;
		// The time moves once a block, so no seconds
		return minutes > 0 ? `${minutes}m` : '<1m';
	}
</script>

{#if governanceState && blockTime !== null}
	<div class="epoch-timer">
		<div class="epoch-info">
			<span class="epoch-label">Epoch</span>
			<span class="epoch-number">{governanceState.epoch.toString()}</span>
		</div>
		<!-- New and larger upvotes close a day before the epoch does -->
		<div class="timer-info">
			{#if period === 'cutoff'}
				<span class="timer-label">Upvotes</span>
				<span class="timer-value cutoff">Closed</span>
			{:else}
				<span class="timer-label">Upvotes close in</span>
				<span class="timer-value open">{timeLeft(governanceState.cutoffStart, blockTime)}</span>
			{/if}
		</div>
		<div class="timer-info">
			<span class="timer-label">Epoch ends in</span>
			<span class="timer-value">{timeLeft(governanceState.epochEnd, blockTime)}</span>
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
		gap: var(--space-16);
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
	}

	.timer-value.open {
		color: var(--color-success-text);
	}

	.timer-value.cutoff {
		color: var(--color-warning-text);
	}
</style>
