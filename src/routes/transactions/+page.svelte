<script lang="ts">
	import { Screen } from '#lib/components/layout/index.js';
	import { Button } from '#lib/components/ui/index.js';
	import { TxStepList } from '#lib/components/transactions/index.js';
	import { getFlowContext } from '#lib/state/transactions/index.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';

	const flowContext = getFlowContext();

	// Reflect the real active transaction flow. There is no persisted history
	// state object, so this mirrors the in-flight flow (same source as the modal) and
	// shows an honest empty state when nothing is running — no fabricated data.
	const flow = $derived(flowContext.flow);
	const isComplete = $derived(flow?.status === 'success');
	const hasError = $derived(flow?.status === 'error');
	const isQueued = $derived(flow?.isQueued === true);
	const isMining = $derived(flow?.isMining === true);
	const isReview = $derived(flow?.status === 'review');
	const isHeld = $derived(flow?.status === 'held');
	// A Retry counting the account's transactions before it asks the wallet again
	const isChecking = $derived(flow?.status === 'building');

	// Its terms are spent, so the form builds it again from what it holds
	function startAgain() {
		flowContext.dismiss();
		window.history.back();
	}
</script>

<Screen title="Transaction" subtitle={flow?.label ?? 'No active transaction'}>
	{#if flow}
		<div class="tx-container">
			<TxStepList steps={flow.steps} currentIndex={flow.currentStepIndex} />

			{#if isComplete}
				<div class="status success">{flowContext.successMessage ?? 'Transaction completed.'}</div>
			{:else if hasError}
				<!-- What it sent may be mined yet, which is no failure -->
				<div class="status {flow.inFlight ? 'unconfirmed' : 'error'}">
					{flow.error ?? 'Transaction failed.'}
				</div>
				{#if flow.spent}
					<Button variant="primary" onclick={startAgain}>Start again</Button>
				{:else}
					<Button variant="primary" onclick={() => flowContext.retry()}>Retry</Button>
				{/if}
			{:else if isHeld}
				<div class="status pending">
					{flow.waiting === 1
						? 'A transaction from this account is still waiting to be mined.'
						: `${flow.waiting} transactions from this account are still waiting to be mined.`}
					Choose in the transaction dialog whether to send this one behind it.
				</div>
			{:else if isChecking}
				<div class="status pending">
					Checking this account's transactions before your wallet is asked again…
				</div>
			{:else if isReview}
				<div class="status pending">Check the figures in the transaction dialog, then confirm.</div>
			{:else if isQueued}
				<div class="status pending">
					Queued in your Safe. The transaction will execute once signed.
				</div>
			{:else if isMining}
				<div class="status pending">Waiting for confirmation…</div>
			{:else}
				<div class="status pending">Confirm in your wallet</div>
			{/if}

			<div class="actions">
				<Button variant="tertiary" onclick={() => window.history.back()}>Back to editing</Button>
			</div>
		</div>
	{:else}
		<div class="empty">
			<p class="empty-title">No transaction in progress.</p>
			<p class="empty-hint">
				Start a borrow, earn, stake, or redeem action and its progress will appear here and in the
				transaction dialog.
			</p>
			<Button variant="secondary" onclick={() => goto(resolve('/'))}>Back to dashboard</Button>
		</div>
	{/if}
</Screen>

<style>
	.tx-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
	}

	.status {
		padding: var(--space-16);
		border-radius: var(--radius-md);
		font-size: var(--text-sm);
	}

	.status.success {
		background-color: color-mix(in srgb, var(--color-positive) 10%, transparent);
		border: 1px solid var(--color-positive);
	}

	.status.error {
		background-color: color-mix(in srgb, var(--color-negative) 10%, transparent);
		border: 1px solid var(--color-negative);
	}

	.status.unconfirmed {
		background-color: var(--color-warning-surface);
		border: 1px solid var(--color-warning);
		color: var(--color-warning-text);
	}

	.status.pending {
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		color: var(--color-content-alt);
	}

	.actions {
		display: flex;
		justify-content: center;
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-12);
		max-width: 480px;
		padding: var(--space-32);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.empty-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.empty-hint {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}
</style>
