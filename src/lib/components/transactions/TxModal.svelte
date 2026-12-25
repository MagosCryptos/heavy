<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Modal, Button, type Theme } from '#lib/components/ui/index.js';
	import { getFlowContext, type RecipeLink } from '#lib/state/transactions/index.js';
	import { getSafeTxUrl } from '#lib/state/deployment/explorer.js';
	import TxStepList from './TxStepList.svelte';

	const flowContext = getFlowContext();

	// Reactive bindings to transaction context
	const flow = $derived(flowContext.flow);
	// A flow wears the theme of the page it was started on, and keeps it
	// wherever the user goes while it runs: the document's theme is read as
	// the flow comes on screen, and not again until another flow does
	const theme = $derived(
		flow ? (document.documentElement.dataset.theme as Theme | undefined) : undefined
	);
	const isComplete = $derived(flow?.status === 'success');
	const hasError = $derived(flow?.status === 'error');
	// What it sent may be mined yet: the wait for it failed, or the wallet
	// changed meanwhile. As while it is mined, Escape doesn't let go of it
	const isUnconfirmed = $derived(hasError && flow?.inFlight === true);
	const isQueued = $derived(flow?.isQueued === true);
	const isMining = $derived(flow?.isMining === true);
	const isReview = $derived(flow?.status === 'review');
	const isHeld = $derived(flow?.status === 'held');
	// A flow on screen is built already: it reads again only where a Retry
	// would ask the wallet for a step it gave no answer for, and counts the
	// account's transactions first
	const isChecking = $derived(flow?.status === 'building');

	// Sent from this app or any other: a new transaction takes the next nonce
	const heldText = $derived(
		flow?.waiting === 1
			? 'A transaction from this account is still waiting to be mined. This one would queue behind it, and if it is this same action, both go through. Wait here until it lands, or speed it up or cancel it in your wallet.'
			: `${flow?.waiting} transactions from this account are still waiting to be mined. This one would queue behind them, and if one of them is this same action, both go through. Wait here until they land, or speed them up or cancel them in your wallet.`
	);

	// The queued proposal in the Safe app, where its co-signers sign it
	const safeTxUrl = $derived.by(() => {
		const proposal = flow?.currentStep?.requestId;
		return isQueued && flow && proposal ? getSafeTxUrl(flow.account, proposal) : null;
	});

	function close() {
		flowContext.dismiss();
	}

	function follow(link: RecipeLink | undefined) {
		if (link) goto(resolve(link.path) + (link.search ?? ''));
		close();
	}

	// Leaving while the wallet is asked, or before what it sent is mined, loses
	// track of it: the app keeps no record of what it sent (docs/decisions.md)
	function warnBeforeLeaving(event: BeforeUnloadEvent) {
		if (!flowContext.flow?.inFlight) return;
		event.preventDefault();
		// What older browsers ask for instead
		event.returnValue = '';
	}

	function handleRetry() {
		// retry() clears the failed step's error state itself and resumes
		// from the failed step
		flowContext.retry();
	}
</script>

<svelte:window onbeforeunload={warnBeforeLeaving} />

{#if flow}
	<Modal
		open
		title={flow.label}
		{theme}
		onclose={close}
		dismissible={isComplete ||
			(hasError && !isUnconfirmed) ||
			isQueued ||
			isReview ||
			isHeld ||
			isChecking}
	>
		<div class="tx-modal-content">
			{#if isReview && flowContext.review}
				<dl class="review">
					{#each flowContext.review as item (item.label)}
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
							{flowContext.successMessage ?? 'Transaction completed successfully!'}
						</span>
					</div>
				{:else if isUnconfirmed}
					<div class="status-message unconfirmed">
						<span class="status-text">{flow.error}</span>
					</div>
					<p class="status-hint">
						The app keeps no record of it: once you close this, follow it in your wallet or with the
						link above.
					</p>
				{:else if hasError}
					<div class="status-message error">
						<span class="status-icon" aria-hidden="true">✕</span>
						<span class="status-text">{flow.error ?? 'Transaction failed'}</span>
					</div>
				{:else if isHeld}
					<div class="status-message pending">
						<span class="status-text">{heldText}</span>
					</div>
				{:else if isChecking}
					<div class="status-message pending">
						<span class="status-text">
							Checking this account's transactions before your wallet is asked again…
						</span>
					</div>
				{:else if isReview}
					<div class="status-message pending">
						<span class="status-text">Check these figures. Nothing is sent until you confirm.</span>
					</div>
				{:else if isQueued}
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
					{#if flowContext.successLink}
						<Button variant="primary" onclick={() => follow(flowContext.successLink)}>
							{flowContext.successLink.label}
						</Button>
					{/if}
					<Button variant="secondary" onclick={close}>Close</Button>
				{:else if hasError}
					{#if flow.spent}
						<!-- The form behind the modal keeps its inputs and takes a fresh quote -->
						<Button variant="primary" onclick={close}>Start again</Button>
					{:else}
						<Button variant="primary" onclick={handleRetry}>Retry</Button>
					{/if}
					{#if flowContext.backLink}
						<Button variant="secondary" onclick={() => follow(flowContext.backLink)}>
							{flowContext.backLink.label}
						</Button>
					{:else if !flow.spent}
						<Button variant="secondary" onclick={close}>Close</Button>
					{/if}
				{:else if isHeld}
					<Button variant="secondary" onclick={() => flowContext.confirm()}>Send anyway</Button>
					<Button variant="secondary" onclick={close}>Cancel</Button>
				{:else if isReview}
					<Button variant="primary" onclick={() => flowContext.confirm()}>Confirm</Button>
					<Button variant="secondary" onclick={close}>Cancel</Button>
				{:else if isQueued}
					<Button variant="secondary" onclick={close}>Close</Button>
				{:else if isChecking}
					<Button variant="secondary" onclick={close}>Cancel</Button>
				{:else}
					<Button variant="secondary" onclick={close} disabled>Cancel</Button>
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
		margin: var(--space-8) 0 0;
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
		color: inherit;
	}

	.status-message.success {
		background-color: var(--color-positive-surface);
		border: 1px solid var(--color-positive);
	}

	.status-message.error {
		background-color: var(--color-negative-surface);
		border: 1px solid var(--color-negative);
	}

	.status-message.unconfirmed {
		background-color: var(--color-warning-surface);
		border: 1px solid var(--color-warning);
		color: var(--color-warning-text);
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
