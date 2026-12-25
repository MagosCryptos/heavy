<script lang="ts">
	interface Props {
		level: 'low' | 'medium' | 'high' | 'critical';
		/** Which risk this is, where a page shows more than one: "Low liquidation risk" */
		kind?: 'liquidation' | 'redemption';
		showLabel?: boolean;
		/** Show only the level ("Low"), where a label beside it names the risk; the rest is still read out */
		brief?: boolean;
	}

	let { level, kind, showLabel = true, brief = false }: Props = $props();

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
	// What a brief badge leaves out of sight
	const briefRest = $derived(kind ? `${kind} risk` : 'risk');
</script>

<div class="risk-badge {level}">
	<span class="dot" aria-hidden="true"></span>
	<!-- Without a visible label the level is still read out: the dot's colour
	     alone carries nothing for a screen reader or a colour-blind reader -->
	{#if brief && showLabel}
		<span class="label">{levelNames[level]}</span>
		<span class="visually-hidden">{briefRest}</span>
	{:else}
		<span class={showLabel ? 'label' : 'visually-hidden'}>{text}</span>
	{/if}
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
		corner-shape: round;
	}

	.low {
		background-color: var(--color-positive-surface);
		color: var(--color-positive-text);
	}

	.low .dot {
		background-color: var(--color-positive);
	}

	.medium {
		background-color: var(--color-warning-surface);
		color: var(--color-warning-text);
	}

	.medium .dot {
		background-color: var(--color-warning);
	}

	.high {
		background-color: var(--color-negative-surface);
		color: var(--color-negative-text);
	}

	.high .dot {
		background-color: var(--color-negative);
	}

	.critical {
		background-color: var(--color-negative-text);
		color: var(--color-on-fill);
	}

	.critical .dot {
		background-color: var(--color-on-fill);
	}
</style>
