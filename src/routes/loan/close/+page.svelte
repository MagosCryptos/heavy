<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		Amount,
		StalePriceNote,
		SwapAgainstOracle,
		TokenAmount
	} from '#lib/components/display/index.js';
	import { SwapLossNotice } from '#lib/components/forms/index.js';
	import { Button, Checkbox, Alert } from '#lib/components/ui/index.js';
	import { ConnectWalletButton } from '#lib/components/layout/index.js';
	import { wallet } from '#lib/state/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import { getFlowContext } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { CloseLoanForm } from '#lib/state/loans/closeLoan.svelte.js';
	import type { CollateralSymbol } from '#lib/types/index.js';
	import { toFloat } from '#lib/utils/decimal.js';
	import { formatNumber } from '#lib/utils/format.js';

	const flowContext = getFlowContext();

	const loanContext = getLoanContext();
	const form = new CloseLoanForm(() => loanContext);
	const submit = new Web3FlowSubmit();

	async function handleClose(e: Event) {
		e.preventDefault();
		const account = wallet.address;
		if (!account || !form.canClose) return;

		await submit.run('close', async () => {
			const closing = await form.prepare(account);
			if (!closing) return;
			await flowContext.start(closing.request, { review: closing.review });
		});
	}
</script>

<div class="close-panel">
	<div class="close-summary">
		<h3 class="summary-title">Close Loan Summary</h3>
		<p class="summary-description">
			Closing your loan will repay all outstanding debt and return your collateral.
		</p>

		<div class="summary-grid">
			<div class="summary-item">
				<span class="summary-label">Collateral to Receive</span>
				<TokenAmount
					value={form.collateralToReceive}
					symbol={form.loan.collateralSymbol}
					size="lg"
				/>
				{#if form.collateralToReceiveValue !== null}
					<span class="summary-secondary">
						~$<Amount value={form.collateralToReceiveValue} decimals={0} />
						<StalePriceNote symbol={form.loan.collateralSymbol as CollateralSymbol} />
					</span>
				{/if}
				{#if form.repayFromCollateral}
					<span class="summary-secondary">after swapping collateral to repay the debt</span>
				{/if}
				<span class="summary-secondary">{form.gasDepositNote}</span>
			</div>

			<div class="summary-item">
				<span class="summary-label">Total Debt to Repay</span>
				<TokenAmount value={form.totalDebt} symbol="BOLD" size="lg" />
			</div>
		</div>

		<div class="breakdown">
			<h4 class="breakdown-title">Debt Breakdown</h4>
			{#each form.debtBreakdown ?? [] as row (row.label)}
				<div class="breakdown-item">
					<span>{row.label}</span>
					<span><Amount value={row.value} decimals={2} suffix=" BOLD" /></span>
				</div>
			{/each}
			<div class="breakdown-item total">
				<span>Total</span>
				<span><Amount value={form.totalDebt} decimals={2} suffix=" BOLD" /></span>
			</div>
		</div>

		{#if form.swap.judged}
			<!-- What repaying from the collateral sells, and how that sale stands against the oracle
			     (SwapLossNotice says it once the oracle has failed) -->
			<div class="breakdown">
				<h4 class="breakdown-title">Sale That Repays It</h4>
				<div class="breakdown-item">
					<span>Collateral Sold</span>
					<span>
						<Amount
							value={form.swap.judged.collateral}
							decimals={4}
							suffix={' ' + form.loan.collateralSymbol}
						/>
					</span>
				</div>
				{#if form.swap.judged.level !== 'unknown'}
					<div class="breakdown-item">
						<span>Its Value at the Oracle Price</span>
						<span><Amount value={form.swap.judged.oracleValue} prefix="$" decimals={2} /></span>
					</div>
					<div class="breakdown-item">
						<span
							title="What the sale gives up against the collateral's value at the oracle price: the pool's price, its fees and what BOLD trades at all count"
						>
							Swap vs Oracle Price
						</span>
						<span><SwapAgainstOracle loss={form.swap.judged.loss} /></span>
					</div>
				{/if}
			</div>
		{/if}
	</div>

	<!-- Repay method -->
	{#if form.hasTrove}
		<div class="repay-method">
			<!-- Only a loan the leverage zapper receives can be closed from its collateral -->
			{#if form.leverable === true}
				<Checkbox
					checked={form.repayFromCollateral}
					label="Repay from collateral (no BOLD needed)"
					onchange={(v) => form.setRepayFromCollateral(v)}
				/>
			{/if}
			<p class="repay-hint">
				{#if form.repayFromCollateral}
					Part of your collateral is swapped to BOLD to clear the debt; the rest is returned to you.
					Required for leveraged positions, which hold no BOLD to repay with.
				{:else}
					The full debt is repaid from the BOLD in your wallet.
				{/if}
				{#if form.leverable === false}
					This loan can't be closed from its collateral: that goes through the app's leverage
					zapper, which can only act on loans a zapper opened, and this one was opened another way.
				{/if}
			</p>
		</div>

		{#if form.leverable === null && loanContext.leverableFailed}
			<Alert variant="warning" title="Couldn't check this loan">
				Couldn't check whether this loan can be closed from its collateral. Until that is known, it
				is closed with BOLD from your wallet.
				<Button variant="secondary" size="sm" onclick={() => loanContext.retryLeverable()}>
					Retry
				</Button>
			</Alert>
		{/if}

		{#if form.repayFromCollateral && form.quoteState === 'unviable'}
			<Alert variant="error" title="Cannot Close From Collateral">
				At the exchange's price now, repaying the debt would take more
				{form.loan.collateralSymbol} than this loan holds, so it cannot be repaid by swapping collateral.
				Repay with BOLD from your wallet instead (uncheck the option above).
			</Alert>
		{:else if form.repayFromCollateral && form.quoteState === 'noLiquidity'}
			<Alert variant="error" title="Not enough liquidity">
				The exchange can't fill the swap that would repay this debt from the collateral. Repay with
				BOLD from your wallet instead (uncheck the option above).
			</Alert>
		{:else if form.repayFromCollateral && form.flashLoanLimit !== null}
			<Alert variant="error" title="Too much to flash-loan">
				Closing from collateral flash-loans the {form.loan.collateralSymbol} it sells, and Balancer, which
				lends it, holds
				<Amount
					value={form.flashLoanLimit}
					decimals={4}
					suffix={' ' + form.loan.collateralSymbol}
				/>, less than this close needs. Repay with BOLD from your wallet instead (uncheck the option
				above).
			</Alert>
		{:else if form.repayFromCollateral && form.quoteState === 'error'}
			<Alert variant="warning" title="Quote Unavailable">
				The collateral-swap amount could not be quoted. Closing from collateral is disabled until
				the quote is available.
			</Alert>
		{/if}
	{/if}

	{#if form.saleUnjudged}
		<Alert variant="warning" title="Price Unavailable">
			The collateral's price could not be read, so the sale that repays the debt can't be checked
			against it. Closing from collateral is disabled until it is available; repaying with BOLD from
			your wallet needs no price (uncheck the option above).
		</Alert>
	{/if}

	<!-- What the sale gives up against the oracle, once it is worth saying -->
	<SwapLossNotice
		check={form.swap}
		symbol={form.loan.collateralSymbol}
		advice="Repaying with BOLD from your wallet avoids the swap (uncheck the option above)."
	/>

	{#if form.boldShort && form.boldNeeded !== null && form.boldBalance !== null}
		<Alert variant="error" title="Insufficient BOLD balance">
			{#if form.shutDown}
				Closing repays the whole debt: {formatNumber(toFloat(form.boldNeeded))} BOLD.
			{:else}
				Closing repays the whole debt, and interest adds to it until the transaction lands, so keep
				0.1% more than the debt: {formatNumber(toFloat(form.boldNeeded))} BOLD.
			{/if}
			Your wallet holds {formatNumber(toFloat(form.boldBalance))} BOLD.
			{#if form.leverable === true}Or repay from collateral instead.{/if}
		</Alert>
	{/if}

	{#if form.ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">{form.ccrBlock.message}</Alert>
	{/if}

	<!-- Warning -->
	<Alert variant="warning" title="Important">
		This action will close your loan position entirely. You will need to open a new loan if you want
		to borrow again.
	</Alert>

	<!-- Confirmation -->
	<Checkbox
		bind:checked={form.confirmed}
		label="I understand that this will close my loan and return my collateral"
	/>

	{#if form.closeError || submit.error}
		<Alert variant="error" title="Error">{form.closeError || submit.error}</Alert>
	{/if}

	{#if !wallet.isConnected}
		<ConnectWalletButton />
	{:else}
		<Button
			variant="negative"
			size="lg"
			disabled={!form.canClose || submit.isSubmitting}
			onclick={handleClose}
		>
			{submit.isSubmitting ? 'Processing...' : 'Close Loan & Withdraw Collateral'}
		</Button>
	{/if}

	<p class="alternative">
		Need to adjust your position instead?
		<a href={resolve('loan/colldebt/') + page.url.search}>Update your collateral or debt</a>
	</p>
</div>

<style>
	.close-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.close-summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.summary-title {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.summary-description {
		color: var(--color-content-alt);
		margin: 0;
	}

	.summary-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-24);
		padding: var(--space-16) 0;
		border-top: 1px solid var(--color-border);
		border-bottom: 1px solid var(--color-border);
	}

	.summary-item {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	/* Two columns of a seven-digit debt don't fit on a phone */
	@media (max-width: 640px) {
		.summary-grid {
			grid-template-columns: 1fr;
		}
	}

	.summary-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary-secondary {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.breakdown {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.breakdown-title {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		margin: 0 0 var(--space-8) 0;
		color: var(--color-content-alt);
	}

	.breakdown-item {
		display: flex;
		justify-content: space-between;
		font-size: var(--text-sm);
	}

	.breakdown-item.total {
		padding-top: var(--space-8);
		border-top: 1px solid var(--color-border);
		font-weight: var(--weight-semibold);
	}

	.repay-method {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
	}

	.repay-hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.alternative {
		text-align: center;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.alternative a {
		color: var(--color-primary);
		text-decoration: none;
	}

	.alternative a:hover {
		text-decoration: underline;
	}
</style>
