<script lang="ts">
	import { InterestRateField } from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import { ConnectWalletButton } from '#lib/components/layout/index.js';
	import { wallet } from '#lib/state/index.js';
	import {
		txContext,
		adjustInterestRateRecipe,
		setBatchManagerRecipe,
		switchBatchManagerRecipe,
		removeFromBatchRecipe
	} from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { RateChangeForm } from '#lib/state/loans/rateChange.svelte.js';
	import { batchCollateralRatioMessage } from '#lib/state/loans/positionChecks.js';
	import { getLoanContext } from '../+layout.svelte';

	const loanContext = getLoanContext();
	const form = new RateChangeForm(() => loanContext);
	const submit = new Web3FlowSubmit();

	async function handleSubmit(e: Event) {
		e.preventDefault();
		const account = wallet.address;
		const choice = account ? form.request(account) : null;
		if (!choice) return;

		await submit.run('rate adjustment', async () => {
			const review = form.feeReview;
			if (choice.recipe === 'switch') {
				await txContext.startFlow(choice.request, switchBatchManagerRecipe, { review });
			} else if (choice.recipe === 'set') {
				await txContext.startFlow(choice.request, setBatchManagerRecipe, { review });
			} else if (choice.recipe === 'remove') {
				await txContext.startFlow(choice.request, removeFromBatchRecipe, { review });
			} else {
				await txContext.startFlow(choice.request, adjustInterestRateRecipe, { review });
			}
		});
	}
</script>

<form class="rate-form" onsubmit={handleSubmit}>
	{#if submit.error}
		<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
	{/if}

	<div class="current-rate">
		<span class="current-label">Current Interest Rate</span>
		<span class="current-value">
			<Amount value={form.loan.interestRate} decimals={2} suffix="%" size="lg" />
		</span>
	</div>

	<!--
		The field owns the delegate picker: it opens the modal for this branch and
		hands back the whole Delegate, which the batch requests need (constraints
		for a join, the rate for a switch).
	-->
	<InterestRateField
		bind:value={form.interestRate}
		bind:mode={form.rateMode}
		label="New Interest Rate"
		branchId={form.loan.branchId}
		debt={form.debtForField}
		delegateAddress={form.selectedDelegate?.address ?? ''}
		disabled={submit.isSubmitting}
		error={form.inputError}
		onchange={() => form.markEdited()}
		onDelegateChange={(delegate) => (form.selectedDelegate = delegate)}
	/>

	<!-- Rate Preview -->
	<UpdateBox title="Rate Change Summary">
		<ValueUpdate
			label={form.rateMode === 'delegate' ? 'Interest Rate (delegate)' : 'Interest Rate'}
		>
			{#snippet before()}
				<Amount
					value={form.currentRateFraction ?? form.loan.interestRate}
					units={16}
					decimals={2}
					suffix="%"
				/>
			{/snippet}
			{#snippet after()}
				<Amount value={form.newRateFraction} units={16} decimals={2} suffix="%" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Yearly Interest">
			{#snippet before()}
				<Amount
					value={form.yearlyInterestAt(form.currentRateFraction)}
					decimals={2}
					prefix="~"
					suffix=" BOLD"
				/>
			{/snippet}
			{#snippet after()}
				<Amount
					value={form.yearlyInterestAt(form.newRateFraction)}
					decimals={2}
					prefix="~"
					suffix=" BOLD"
				/>
			{/snippet}
		</ValueUpdate>
		<ValueUpdate
			label="Debt in Front"
			title="Debt at lower rates, redeemed before this loan (estimated from rate brackets)"
		>
			{#snippet before()}
				<Amount value={form.currentExposure?.debtInFront ?? null} decimals={0} suffix=" BOLD" />
			{/snippet}
			{#snippet after()}
				<Amount value={form.newExposure?.debtInFront ?? null} decimals={0} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Redemption Risk">
			{#snippet before()}
				{#if form.currentExposure}
					<RiskBadge level={form.currentExposure.risk} kind="redemption" brief />
				{:else}
					—
				{/if}
			{/snippet}
			{#snippet after()}
				{#if form.newExposure}
					<RiskBadge level={form.newExposure.risk} kind="redemption" brief />
				{:else}
					—
				{/if}
			{/snippet}
		</ValueUpdate>
		{#if form.showsFee}
			<ValueUpdate label="Management Fee">
				{#snippet before()}
					<Amount
						value={form.currentFee === null ? null : form.currentFee * 100}
						decimals={2}
						suffix="% / year"
					/>
				{/snippet}
				{#snippet after()}
					<Amount
						value={form.newFee === null ? null : form.newFee * 100}
						decimals={2}
						suffix="% / year"
					/>
				{/snippet}
			</ValueUpdate>
		{/if}
		<ValueUpdate label="Outstanding Debt">
			{#snippet after()}
				<Amount value={form.outstandingDebt} decimals={0} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate
			label="Upfront Fee"
			title="Charged on a rate change within 7 days of the previous one, and on every delegate join or switch"
		>
			{#snippet after()}
				<Amount value={form.upfrontFee.current} decimals={2} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
	</UpdateBox>

	<!--
		The protocol charges an upfront fee (~7 days of interest on the entire
		debt) for any rate change made within 7 days of the previous one, and
		says nothing about it on-chain. Warn while the cooldown is running, and
		confirm when it isn't.

		Joining a batch is charged regardless of the cooldown
		(BorrowerOperations.setInterestBatchManager: "An upfront fee is always
		charged upon joining a batch"), and switchBatchManager ends in that same
		join — so in delegate mode the cooldown says nothing about the fee.

		Leaving a batch at its own rate is free regardless of the cooldown. That
		is only known once the live read has landed (cooldown.known is false
		until then): before it, the rate in hand is the subgraph's, which can
		trail a recent change by the delegate.
	-->
	{#if form.belowBatchFloor}
		<Alert variant="error" title="Not enough collateral for a batch">
			{batchCollateralRatioMessage(form.loan.branchId)} Add collateral or repay debt on the Update Loan
			tab first.
		</Alert>
	{/if}

	{#if form.ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">
			{form.ccrBlock.message}
			{form.ccrHint}
		</Alert>
	{/if}

	{#if form.rateMode === 'delegate' && !form.isZombie}
		<Alert variant="warning" title="Delegating is not free">
			Joining or switching a delegate always charges an upfront fee of about a week's interest on
			your whole debt, regardless of when you last changed your rate.
		</Alert>
	{:else if form.isInBatch && form.keepingRate && form.cooldown.known && !form.isZombie}
		<Alert variant="success" title="No upfront fee">
			Leaving your delegate at its current rate is free at any time. The loan keeps the rate it has
			now, and you manage it yourself from here on.
		</Alert>
	{:else if form.cooldown.running && !form.isZombie}
		<Alert variant="warning" title="This change is not free">
			The last rate change on this loan was under 7 days ago, so the protocol adds an upfront fee of
			about a week's interest on your whole debt. Waiting {form.cooldown.remaining} avoids it.
		</Alert>
	{:else if form.cooldown.over && !form.isZombie}
		<Alert variant="success" title="No upfront fee">
			The last rate change was more than 7 days ago, so this one is free.
		</Alert>
	{/if}

	<!-- Info about interest rates -->
	<Alert variant="info" title="About Interest Rates">
		<ul>
			<li>Higher rates provide more protection against redemptions</li>
			<li>Lower rates mean less interest payments but higher redemption risk</li>
			<li>Delegating rate management lets a batch manager optimize your rate</li>
		</ul>
	</Alert>

	{#if form.isZombie}
		<Alert variant="warning" title="Interest rate locked">
			This loan's debt was redeemed below the 2,000 BOLD minimum, so the protocol treats it as
			inactive and rejects rate changes. On the Update Loan tab, borrow enough to bring the debt
			back to at least 2,000 BOLD, or close the loan.
		</Alert>
	{/if}

	{#if !wallet.isConnected}
		<ConnectWalletButton />
	{:else}
		<Button
			type="submit"
			variant="primary"
			size="lg"
			disabled={!form.isValid || submit.isSubmitting}
		>
			{#if submit.isSubmitting}
				Processing...
			{:else if form.rateMode === 'delegate'}
				{form.selectedDelegate ? 'Set Delegate' : 'Select a Delegate'}
			{:else if form.isInBatch}
				{form.keepingRate ? 'Remove Delegate' : 'Remove Delegate & Set Rate'}
			{:else}
				Update Interest Rate
			{/if}
		</Button>
	{/if}
</form>

<style>
	.rate-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.current-rate {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.current-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.current-value {
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
	}
</style>
