<script lang="ts">
	import { AmountInput, RiskAcknowledgment } from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Tabs, tabPanel, Alert } from '#lib/components/ui/index.js';
	import { ConnectWalletButton } from '#lib/components/layout/index.js';
	import { wallet } from '#lib/state/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import { AdjustLoanForm } from '#lib/state/loans/adjustLoan.svelte.js';
	import { batchCollateralRatioMessage } from '#lib/state/loans/positionChecks.js';
	import { getFlowContext } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';

	const flowContext = getFlowContext();

	const loanContext = getLoanContext();
	const form = new AdjustLoanForm(() => loanContext);
	const panelId = $props.id();
	const submit = new Web3FlowSubmit();

	const modeTabs = [
		{ id: 'add', label: 'Add' },
		{ id: 'remove', label: 'Remove' }
	];

	async function handleSubmit(e: Event) {
		e.preventDefault();
		const account = wallet.address;
		const request = account ? form.request(account) : null;
		if (!request) return;

		await submit.run('adjust', async () => {
			// Only once the flow succeeds, Retry included: a failed flow keeps
			// the user's input. The position and the balances are read again by
			// themselves (adjustTrove in transactions/invalidations.ts).
			await flowContext.start(request, { onSuccess: () => form.reset() });
		});
	}
</script>

<form class="colldebt-form" onsubmit={handleSubmit}>
	{#if submit.error}
		<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
	{/if}

	<div class="mode-selector">
		<Tabs
			tabs={modeTabs}
			active={form.mode}
			onchange={(id) => (form.mode = id as 'add' | 'remove')}
			{panelId}
		/>
	</div>

	<div class="inputs" {...tabPanel(panelId, form.mode)}>
		<AmountInput
			bind:value={form.collateralAmount}
			symbol={form.loan.collateralSymbol}
			label={form.mode === 'add' ? 'Add Collateral' : 'Remove Collateral'}
			maxValue={form.mode === 'remove' ? form.maxRemoval : undefined}
			placeholder="0.00"
			error={form.collateralError}
		/>

		<AmountInput
			bind:value={form.debtAmount}
			symbol="BOLD"
			label={form.mode === 'add' ? 'Borrow More' : 'Repay Debt'}
			maxValue={form.mode === 'remove' ? form.maxRepay : undefined}
			placeholder="0.00"
			error={form.debtError}
		/>
	</div>

	<!-- Updated Loan Preview -->
	<UpdateBox title="Updated Loan Position">
		<ValueUpdate label="Collateral">
			{#snippet before()}
				<Amount
					value={form.currentCollateralValue}
					decimals={4}
					suffix={' ' + form.loan.collateralSymbol}
				/>
			{/snippet}
			{#snippet after()}
				<Amount
					value={form.newCollateralValueExact}
					decimals={4}
					suffix={' ' + form.loan.collateralSymbol}
				/>
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Debt">
			{#snippet before()}
				<Amount value={form.currentDebtValue} decimals={2} suffix=" BOLD" />
			{/snippet}
			{#snippet after()}
				<Amount value={form.newDebtValueExact} decimals={2} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		{#if form.mode === 'add'}
			<ValueUpdate
				label="Upfront Fee"
				title="Charged once on borrowing more: about 7 days of interest"
			>
				{#snippet after()}
					<Amount value={form.upfrontFee.current} decimals={2} suffix=" BOLD" />
				{/snippet}
			</ValueUpdate>
		{/if}
		<ValueUpdate label="LTV">
			{#snippet before()}
				<Amount value={form.positionNow.ltv} decimals={1} suffix="%" />
			{/snippet}
			{#snippet after()}
				<Amount value={form.positionAfter.ltv} decimals={1} suffix="%" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Liquidation Price">
			{#snippet before()}
				<Amount value={form.positionNow.liquidationPrice} prefix="$" decimals={0} />
			{/snippet}
			{#snippet after()}
				<Amount value={form.positionAfter.liquidationPrice} prefix="$" decimals={0} />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Risk Level">
			{#snippet before()}
				{#if form.positionNow.riskLevel !== null}
					<RiskBadge level={form.positionNow.riskLevel} kind="liquidation" brief />
				{:else}
					—
				{/if}
			{/snippet}
			{#snippet after()}
				{#if form.positionAfter.riskLevel !== null}
					<RiskBadge level={form.positionAfter.riskLevel} kind="liquidation" brief />
				{:else}
					—
				{/if}
			{/snippet}
		</ValueUpdate>
	</UpdateBox>

	<!-- Liquidation-risk acknowledgment gate -->
	{#if form.hasAnyChange}
		<RiskAcknowledgment status={form.shownStatus} bind:acknowledged={form.acknowledged} />
	{/if}

	{#if form.minDebtMessage}
		<Alert variant="error" title="Below the minimum debt">{form.minDebtMessage}</Alert>
	{/if}

	{#if form.ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">{form.ccrBlock.message}</Alert>
	{/if}

	{#if form.belowBatchFloor}
		<Alert variant="error" title="Not enough collateral for a batch">
			{batchCollateralRatioMessage(form.loan.branchId)}
		</Alert>
	{/if}

	{#if !form.hasPrice}
		<Alert variant="warning" title="Price Unavailable">
			The live collateral price could not be fetched. Position changes are disabled until it is
			available, as the risk preview depends on it.
		</Alert>
	{/if}

	{#if form.overRemoval}
		<Alert variant="error">Cannot remove more collateral than you have deposited.</Alert>
	{:else if form.overRepayment}
		<Alert variant="error">Cannot repay more debt than you owe.</Alert>
	{:else if !wallet.isConnected}
		<ConnectWalletButton />
	{:else}
		<Button
			type="submit"
			variant="primary"
			size="lg"
			disabled={!form.isValid || submit.isSubmitting}
		>
			{submit.isSubmitting
				? 'Processing...'
				: form.mode === 'add'
					? 'Add to Position'
					: 'Remove from Position'}
		</Button>
	{/if}
</form>

<style>
	.colldebt-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.mode-selector {
		margin-bottom: var(--space-8);
	}

	.inputs {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}
</style>
