<script lang="ts">
	interface Props {
		level: 'low' | 'medium' | 'high' | 'critical';
		/** Which risk this is, where a page shows more than one: "Low liquidation risk" */
		kind?: 'liquidation' | 'redemption';
		showLabel?: boolean;
	}

	let { level, kind, showLabel = true }: Props = $props();

	const labels: Record<typeof level, string> = {
		low: 'Low Risk',
		medium: 'Medium Risk',
		high: 'High Risk',
		critical: 'Critical'
	};
	const levelNames: Record<typeof level, string> = {
		low: 'Low',
		medium: 'Medium',
		high: 'High',
		critical: 'Critical'
	};
	const text = $derived(kind ? `${levelNames[level]} ${kind} risk` : labels[level]);
</script>

<div class="risk-badge {level}">
	<span class="dot" aria-hidden="true"></span>
	<!-- Without a visible label the level is still read out: the dot's colour
	     alone carries nothing for a screen reader or a colour-blind reader -->
	<span class={showLabel ? 'label' : 'visually-hidden'}>{text}</span>
</div>

<style>
	.risk-badge {
		display: inline-flex;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-4) var(--space-12);
		border-radius: var(--radius-full);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
	}

	.low {
		background-color: var(--color-positive-surface);
		color: var(--color-positive);
	}

	.low .dot {
		background-color: var(--color-positive);
	}

	.medium {
		background-color: var(--color-warning-surface);
		color: var(--color-warning);
	}

	.medium .dot {
		background-color: var(--color-warning);
	}

	.high {
		background-color: var(--color-negative-surface);
		color: var(--color-negative);
	}

	.high .dot {
		background-color: var(--color-negative);
	}

	.critical {
		background-color: var(--color-negative);
		color: white;
	}

	.critical .dot {
		background-color: white;
	}
</style>
