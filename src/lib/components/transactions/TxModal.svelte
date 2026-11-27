<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Modal, Button } from '#lib/components/ui/index.js';
	import { txContext } from '#lib/transactions/context.svelte.js';
	import type { TxFlowLink } from '#lib/transactions/types.js';
	import { getSafeTxUrl } from '#lib/models/facts/explorer.js';
	import TxStepList from './TxStepList.svelte';

	// Reactive bindings to transaction context
	const flow = $derived(txContext.flow);
	const isOpen = $derived(txContext.isOpen);
	const isComplete = $derived(txContext.isComplete);
	const hasError = $derived(txContext.hasError);
	const isSafeQueued = $derived(txContext.isSafeQueued);
	const isMining = $derived(txContext.isMining);
	const isReview = $derived(txContext.isReview);
	const isHeld = $derived(txContext.isHeld);

	// Sent from this app or any other: a new transaction takes the next nonce
	const heldText = $derived(
		flow?.waiting === 1
			? 'A transaction from this account is still waiting to be mined. This one would queue behind it, and if it is this same action, both go through. Wait here until it lands, or speed it up or cancel it in your wallet.'
			: `${flow?.waiting} transactions from this account are still waiting to be mined. This one would queue behind them, and if one of them is this same action, both go through. Wait here until they land, or speed them up or cancel them in your wallet.`
	);

	// The queued proposal in the Safe app, where its co-signers sign it
	const safeTxUrl = $derived.by(() => {
		const safeTxHash = txContext.currentStep?.safeTxHash;
		return isSafeQueued && flow?.safe && safeTxHash ? getSafeTxUrl(flow.safe, safeTxHash) : null;
	});

	function handleClose() {
		if (isComplete || hasError) {
			txContext.dismiss();
		} else {
			txContext.close();
		}
	}

	function follow(link: TxFlowLink | undefined) {
		if (link) goto(resolve(link.path) + (link.search ?? ''));
		txContext.dismiss();
	}

	// Leaving while the wallet is asked, or before what it sent is mined, loses
	// track of it: the app keeps no record of what it sent (docs/decisions.md)
	function warnBeforeLeaving(event: BeforeUnloadEvent) {
		if (!txContext.inFlight) return;
		event.preventDefault();
		// What older browsers ask for instead
		event.returnValue = '';
	}

	function handleRetry() {
		// retry() clears the failed step's error state itself and resumes
		// from the failed step
		txContext.retry();
	}
</script>

<svelte:window onbeforeunload={warnBeforeLeaving} />

{#if isOpen && flow}
	<Modal
		open={isOpen}
		title={flow.title}
		onclose={handleClose}
		dismissible={isComplete || hasError || isSafeQueued || isReview || isHeld}
	>
		<div class="tx-modal-content">
			{#if isReview && flow.review}
				<dl class="review">
					{#each flow.review as item (item.label)}
						<div class="review-row">
							<dt>{item.label}</dt>
							<dd>{item.value}</dd>
						</div>
					{/each}
				</dl>
			{/if}

			<!-- Progress Steps -->
			<TxStepList steps={flow.steps} currentIndex={flow.currentStepIndex} />

			<!-- Status Messages. The region stays in the DOM while the modal is
			     open, so a screen reader announces each change of status -->
			<div class="status-region" role="status" aria-live="polite" aria-atomic="true">
				{#if isComplete}
					<div class="status-message success">
						<span class="status-icon" aria-hidden="true">✓</span>
						<span class="status-text">
							{flow.successMessage ?? 'Transaction completed successfully!'}
						</span>
					</div>
				{:else if hasError}
					<div class="status-message error">
						<span class="status-icon" aria-hidden="true">✕</span>
						<span class="status-text">{flow.error ?? 'Transaction failed'}</span>
					</div>
				{:else if isHeld}
					<div class="status-message pending">
						<span class="status-text">{heldText}</span>
					</div>
				{:else if isReview}
					<div class="status-message pending">
						<span class="status-text">Check these figures. Nothing is sent until you confirm.</span>
					</div>
				{:else if isSafeQueued}
					<div class="status-message pending safe-queued">
						<span class="status-text">
							Queued in your Safe. You can close this; the transaction will still execute once
							signed.
						</span>
						{#if safeTxUrl}
							<a class="safe-link" href={safeTxUrl} target="_blank" rel="noopener noreferrer">
								Open it in the Safe app ↗
							</a>
						{/if}
					</div>
				{:else if isMining}
					<div class="status-message pending">
						<span class="status-text">Waiting for confirmation…</span>
					</div>
				{:else}
					<div class="status-message pending">
						<span class="status-text">Confirm in your wallet</span>
					</div>
					<!-- Cancel is off while the wallet is asked, so a request it never answers
					     leaves only the page itself to get out of -->
					<p class="status-hint">
						If no prompt appears, reload the page. Nothing is sent until you confirm.
					</p>
				{/if}
			</div>

			<!-- Actions -->
			<div class="tx-modal-actions">
				{#if isComplete}
					{#if flow.successLink}
						<Button variant="primary" onclick={() => follow(flow.successLink)}>
							{flow.successLink.label}
						</Button>
					{/if}
					<Button variant="secondary" onclick={() => txContext.dismiss()}>Close</Button>
				{:else if hasError}
					{#if flow.needsRestart}
						<!-- The form behind the modal keeps its inputs and takes a fresh quote -->
						<Button variant="primary" onclick={() => txContext.dismiss()}>Start again</Button>
					{:else}
						<Button variant="primary" onclick={handleRetry}>Retry</Button>
					{/if}
					{#if flow.backLink}
						<Button variant="secondary" onclick={() => follow(flow.backLink)}>
							{flow.backLink.label}
						</Button>
					{:else if !flow.needsRestart}
						<Button variant="secondary" onclick={() => txContext.dismiss()}>Close</Button>
					{/if}
				{:else if isHeld}
					<Button variant="secondary" onclick={() => txContext.confirm()}>Send anyway</Button>
					<Button variant="secondary" onclick={handleClose}>Cancel</Button>
				{:else if isReview}
					<Button variant="primary" onclick={() => txContext.confirm()}>Confirm</Button>
					<Button variant="secondary" onclick={handleClose}>Cancel</Button>
				{:else if isSafeQueued}
					<Button variant="secondary" onclick={handleClose}>Close</Button>
				{:else}
					<Button variant="secondary" onclick={handleClose} disabled>Cancel</Button>
				{/if}
			</div>
		</div>
	</Modal>
{/if}

<style>
	.tx-modal-content {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		padding: var(--space-16) 0;
	}

	.status-hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.review {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		margin: 0;
		padding: var(--space-16);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	.review-row {
		display: flex;
		justify-content: space-between;
		gap: var(--space-16);
		font-size: var(--text-sm);
	}

	.review-row dt {
		color: var(--color-content-alt);
	}

	.review-row dd {
		margin: 0;
		font-weight: var(--weight-medium);
		text-align: right;
		overflow-wrap: anywhere;
	}

	.status-message {
		display: flex;
		align-items: center;
		gap: var(--space-12);
		padding: var(--space-16);
		border-radius: var(--radius-md);
	}

	.status-message.safe-queued {
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-8);
	}

	.safe-link {
		font-size: var(--text-sm);
		color: var(--color-primary);
	}

	.status-message.success {
		background-color: color-mix(in srgb, var(--color-positive) 10%, transparent);
		border: 1px solid var(--color-positive);
	}

	.status-message.error {
		background-color: color-mix(in srgb, var(--color-negative) 10%, transparent);
		border: 1px solid var(--color-negative);
	}

	.status-message.pending {
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
	}

	.status-icon {
		font-size: var(--text-lg);
		font-weight: var(--weight-bold);
	}

	.status-message.success .status-icon {
		color: var(--color-positive-text);
	}

	.status-message.error .status-icon {
		color: var(--color-negative-text);
	}

	.status-text {
		font-size: var(--text-sm);
		/* A reason can quote an address or a long revert string */
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.tx-modal-actions {
		display: flex;
		gap: var(--space-12);
		justify-content: flex-end;
	}
</style>
