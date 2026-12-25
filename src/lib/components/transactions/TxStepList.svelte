<script lang="ts">
	import type { Web3FlowStep } from '#lib/web3state/index.js';
	import { LoadingSpinner } from '#lib/components/ui/index.js';
	import { getTxExplorerUrl } from '#lib/state/deployment/explorer.js';

	/** What the list draws of a step */
	type Step = Pick<Web3FlowStep, 'id' | 'label' | 'status' | 'hash' | 'requestId' | 'unmined'>;

	interface Props {
		steps: Step[];
		currentIndex: number;
	}

	let { steps, currentIndex }: Props = $props();

	/**
	 * What still stands of a step that is no longer followed: the transaction
	 * may be mined yet, and a Safe holds its proposal. Null for one that failed
	 */
	function whatStands(step: Step): string | null {
		if (step.status !== 'error') return null;
		if (step.unmined) return 'Sent, not confirmed yet';
		return step.requestId && !step.hash ? 'Proposed in your Safe' : null;
	}

	function getStepIcon(step: Step, index: number): string {
		switch (step.status) {
			case 'success':
				return '✓';
			case 'error':
				return whatStands(step) ? '…' : '✕';
			default:
				return (index + 1).toString();
		}
	}

	function getStepClass(step: Step): string {
		switch (step.status) {
			case 'success':
				return 'step-success';
			case 'error':
				return whatStands(step) ? 'step-stands' : 'step-error';
			case 'pending':
			case 'confirming':
				return 'step-active';
			default:
				return 'step-idle';
		}
	}
</script>

<div class="step-list">
	{#each steps as step, index (step.id)}
		<div class="step {getStepClass(step)}">
			<div class="step-indicator">
				{#if step.status === 'pending' || step.status === 'confirming'}
					<LoadingSpinner size="sm" />
				{:else}
					<span class="step-number">{getStepIcon(step, index)}</span>
				{/if}
			</div>
			<div class="step-content">
				<span class="step-label">{step.label}</span>
				{#if step.status === 'confirming'}
					<span class="step-subtitle">Waiting for confirmation…</span>
				{:else if whatStands(step)}
					<span class="step-subtitle">{whatStands(step)}</span>
				{:else if step.status === 'error'}
					<!-- The reason is shown once, in the modal's status message -->
					<span class="step-error-message">Failed</span>
				{/if}
				{#if step.hash}
					<a
						href={getTxExplorerUrl(step.hash)}
						target="_blank"
						rel="noopener noreferrer"
						class="step-tx-link"
					>
						View transaction ↗
					</a>
				{/if}
			</div>
		</div>
		{#if index < steps.length - 1}
			<div class="step-connector {index < currentIndex ? 'connector-complete' : ''}"></div>
		{/if}
	{/each}
</div>

<style>
	.step-list {
		display: flex;
		flex-direction: column;
		gap: 0;
	}

	.step {
		display: flex;
		align-items: flex-start;
		gap: var(--space-12);
		padding: var(--space-12) 0;
	}

	.step-indicator {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		corner-shape: round;
		background-color: var(--color-surface-secondary);
		border: 2px solid var(--color-border);
		flex-shrink: 0;
	}

	.step-number {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		color: var(--color-content-alt);
	}

	.step-content {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding-top: var(--space-4);
	}

	.step-label {
		font-weight: var(--weight-medium);
	}

	.step-subtitle {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.step-error-message {
		font-size: var(--text-sm);
		color: var(--color-negative-text);
	}

	.step-tx-link {
		font-size: var(--text-sm);
		color: inherit;
	}

	.step-tx-link:hover {
		text-decoration: underline;
	}

	.step-connector {
		width: 2px;
		height: 24px;
		background-color: var(--color-border);
		margin-left: 15px;
	}

	.connector-complete {
		background-color: var(--color-positive);
	}

	/* Step states */
	.step-success .step-indicator {
		background-color: var(--color-positive-text);
		border-color: var(--color-positive-text);
	}

	.step-success .step-number {
		color: var(--color-on-fill);
	}

	.step-error .step-indicator {
		background-color: var(--color-negative-text);
		border-color: var(--color-negative-text);
	}

	.step-error .step-number {
		color: var(--color-on-fill);
	}

	.step-stands .step-indicator {
		background-color: var(--color-warning-surface);
		border-color: var(--color-warning);
	}

	.step-stands .step-number {
		color: var(--color-warning-text);
	}

	.step-active .step-indicator {
		border-color: var(--color-accent-line);
	}

	.step-idle {
		opacity: 0.5;
	}
</style>
