<script lang="ts">
	import {
		RiskAcknowledgment,
		LiquidationPriceInput,
		SwapLossNotice,
		WayBackNotice
	} from '#lib/components/forms/index.js';
	import {
		Amount,
		RiskBadge,
		SwapAgainstOracle,
		ValueUpdate
	} from '#lib/components/display/index.js';
	import { Button, Slider, Alert } from '#lib/components/ui/index.js';
	import { ConnectWalletButton } from '#lib/components/layout/index.js';
	import { wallet } from '#lib/state/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import { getFlowContext } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { LeverageChangeForm } from '#lib/state/loans/leverageChange.svelte.js';
	import { MIN_DEBT_BOLD, batchCollateralRatioMessage } from '#lib/state/loans/positionChecks.js';

	const flowContext = getFlowContext();

	// Keep the context object intact — destructuring its getters once would
	// freeze trove/loan at mount time, before troves load
	const ctx = getLoanContext();
	const form = new LeverageChangeForm(() => ctx);
	const submit = new Web3FlowSubmit();

	async function handleAdjust() {
		const account = wallet.address;
		const adjustment = account ? form.request(account) : null;
		if (!adjustment) return;

		await submit.run('adjust leverage', async () => {
			// After a confirmed change, Retry included, the slider follows the
			// new leverage again (the position is read again by itself)
			await flowContext.start(adjustment.request, {
				review: adjustment.review,
				onSuccess: () => form.reset()
			});
		});
	}
</script>

<div class="leverage-container">
	{#if submit.error}
		<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
	{/if}

	<div class="current-leverage">
		<span class="label">Current Leverage</span>
		<span class="value">
			{#if form.hasPrice}{form.currentLeverage.toFixed(1)}x{:else}—{/if}
		</span>
	</div>

	<div class="leverage-adjust">
		<div class="adjust-header">
			<span class="label">Target Leverage</span>
			<span class="value">{form.targetLeverage.toFixed(1)}x</span>
		</div>
		<Slider
			bind:value={form.targetLeverage}
			ariaLabel="Target leverage"
			valueText="{form.targetLeverage.toFixed(1)}x"
			onchange={() => form.markAdjusted()}
			min={1}
			max={form.maxLeverage}
			step={0.1}
			showRange={false}
		/>
		<div class="leverage-range">
			<span>1x (No leverage)</span>
			<span>{form.maxLeverage.toFixed(1)}x (Max)</span>
		</div>
		<LiquidationPriceInput
			liquidationPrice={form.hasPrice ? form.projected.liquidationPrice : null}
			collPrice={form.collateralPrice}
			branchId={form.loan.branchId}
			minLeverage={1}
			maxLeverage={form.maxLeverage}
			onleverage={(value) => form.setTarget(value)}
		/>
	</div>

	{#if form.hasTrove && form.isZombie}
		<Alert variant="warning" title="Loan redeemed below the minimum">
			A redemption took this loan's debt under 2,000 BOLD, so the protocol treats it as inactive and
			rejects the adjustment leverage changes rely on. On the Update Loan tab, borrow enough to
			bring the debt back to at least 2,000 BOLD, or close the loan.
		</Alert>
	{:else if form.hasTrove && form.leverable === false}
		<Alert variant="info" title="Leverage not available for this loan">
			Leverage changes go through the app's leverage zapper, which can only act on loans a zapper
			opened. This one was opened another way, directly on the protocol for instance. Use the Update
			Loan tab to add or remove collateral and debt.
		</Alert>
	{:else if form.hasTrove && ctx.leverableFailed}
		<Alert variant="warning" title="Couldn't check this loan">
			Couldn't check whether the leverage zapper can act on this loan.
			<Button variant="secondary" size="sm" onclick={() => ctx.retryLeverable()}>Retry</Button>
		</Alert>
	{/if}

	{#if !form.hasPrice}
		<Alert variant="warning" title="Price Unavailable">
			The live collateral price could not be fetched. Leverage adjustments are disabled until it is
			available, as all projections depend on it.
		</Alert>
	{/if}

	{#if form.hasSignificantChange && form.hasPrice}
		<div class="projection">
			<h4 class="projection-title">
				{form.isIncreasing ? 'Increasing' : 'Decreasing'} Leverage
			</h4>

			{#if form.isIncreasing}
				<Alert variant="warning" title="Leverage Increase">
					Increasing leverage will borrow more BOLD and buy additional collateral. This increases
					your exposure and liquidation risk.
				</Alert>
			{:else if form.raisesLtv && form.currentQuote}
				<Alert variant="error" title="This sale would not lower the LTV">
					The exchange would pay at least
					<Amount value={form.currentQuote.boldAmount} decimals={2} suffix=" BOLD" /> for
					<Amount
						value={form.currentQuote.flashLoanAmount}
						decimals={4}
						suffix={' ' + form.loan.collateralSymbol}
					/>, less than the debt that collateral backs now, so the loan would end with less
					collateral and a higher LTV than it has. Choose a smaller change, or repay BOLD on the
					Update Loan tab.
				</Alert>
			{:else}
				<Alert variant="info" title="Leverage Decrease">
					Decreasing leverage will sell some collateral to repay BOLD debt. This reduces your
					exposure and liquidation risk.
				</Alert>
			{/if}

			{#if form.isEstimate}
				<p class="projection-note">
					Estimated at the oracle price until the swap is quoted. The change uses what the exchange
					quotes.
				</p>
			{/if}

			<div class="projection-rows">
				<ValueUpdate label="Leverage">
					{#snippet before()}
						<Amount value={form.currentLeverage} decimals={1} suffix="x" />
					{/snippet}
					{#snippet after()}
						<Amount value={form.projectedLeverage} decimals={1} suffix="x" />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="Collateral">
					{#snippet before()}
						<Amount value={form.collWei} decimals={4} suffix={' ' + form.loan.collateralSymbol} />
					{/snippet}
					{#snippet after()}
						<Amount
							value={form.projectedCollWei}
							decimals={4}
							suffix={' ' + form.loan.collateralSymbol}
						/>
					{/snippet}
				</ValueUpdate>
				<ValueUpdate
					label={form.isEstimate ? 'Debt (estimate)' : form.isDecreasing ? 'Debt, at most' : 'Debt'}
				>
					{#snippet before()}
						<Amount value={form.debtWei} decimals={2} suffix=" BOLD" />
					{/snippet}
					{#snippet after()}
						<Amount value={form.projectedDebtValue} decimals={2} suffix=" BOLD" />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="LTV">
					{#snippet before()}
						<Amount
							value={form.currentLtv === null ? null : form.currentLtv * 100}
							decimals={1}
							suffix="%"
						/>
					{/snippet}
					{#snippet after()}
						<Amount value={form.projectedLtv * 100} decimals={1} suffix="%" />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="Liquidation Price">
					{#snippet before()}
						<Amount value={form.current.liquidationPrice} prefix="$" decimals={2} />
					{/snippet}
					{#snippet after()}
						<Amount value={form.projected.liquidationPrice} prefix="$" decimals={2} />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="Risk Level">
					{#snippet before()}
						{#if form.current.riskLevel !== null}
							<RiskBadge level={form.current.riskLevel} kind="liquidation" brief />
						{:else}
							—
						{/if}
					{/snippet}
					{#snippet after()}
						{#if form.projected.riskLevel !== null}
							<RiskBadge level={form.projected.riskLevel} kind="liquidation" brief />
						{:else}
							—
						{/if}
					{/snippet}
				</ValueUpdate>
				<ValueUpdate
					label="Price Impact"
					title="How much worse the swap's rate is than for a small trade"
				>
					{#snippet after()}
						<Amount
							value={form.currentQuote?.priceImpact == null
								? null
								: form.currentQuote.priceImpact * 100}
							decimals={2}
							suffix="%"
						/>
					{/snippet}
				</ValueUpdate>
				<ValueUpdate
					label="Swap vs Oracle Price"
					title="What the swap gives up against the collateral's value at the oracle price: the pool's price, its fees and what BOLD trades at all count"
				>
					{#snippet after()}
						<SwapAgainstOracle loss={form.swap.judged?.loss} />
					{/snippet}
				</ValueUpdate>
				{#if form.isIncreasing}
					<ValueUpdate
						label="Selling It Back vs Oracle Price"
						title="What the exchange would pay now for the collateral this swap buys, against its value at the oracle price. A leveraged position is left by selling collateral this way, unless its debt is repaid with BOLD from elsewhere"
					>
						{#snippet after()}
							<SwapAgainstOracle loss={form.wayBack?.loss} />
						{/snippet}
					</ValueUpdate>
				{/if}
			</div>
		</div>
	{/if}

	{#if form.quote.noLiquidity && form.hasSignificantChange}
		<Alert variant="error" title="Not enough liquidity">
			Not enough liquidity for this size. The exchange can't fill the swap, so choose a smaller
			change.
		</Alert>
	{:else if form.quote.flashLoanLimit !== null && form.hasSignificantChange}
		<Alert variant="error" title="Too much to flash-loan">
			The collateral this change moves comes from a flash loan, and Balancer, which lends it, holds
			<Amount
				value={form.quote.flashLoanLimit}
				decimals={4}
				suffix={' ' + form.loan.collateralSymbol}
			/>. Choose a smaller change.
		</Alert>
	{:else if form.quote.unavailable && form.hasSignificantChange}
		<Alert variant="warning" title="Quote unavailable">
			The swap couldn't be quoted, so the change can't be made yet. The quote is retried every 12
			seconds.
		</Alert>
	{/if}

	<!-- What the swap gives up against the oracle, once it is worth saying -->
	{#if form.showsSwapLoss}
		<SwapLossNotice
			check={form.swap}
			symbol={form.loan.collateralSymbol}
			advice="A smaller change moves the pool less."
		/>
	{/if}

	<!-- Whether the collateral a lever up buys could be sold back: a warning, nothing to accept -->
	{#if form.showsSwapLoss}
		<WayBackNotice wayBack={form.wayBack} symbol={form.loan.collateralSymbol} />
	{/if}

	<!-- Liquidation-risk acknowledgment gate -->
	{#if form.hasSignificantChange}
		<RiskAcknowledgment status={form.status} bind:acknowledged={form.acknowledged} />
	{/if}

	{#if form.showsBatchFloor}
		<Alert variant="error" title="Not enough collateral for a batch">
			{batchCollateralRatioMessage(form.loan.branchId)}
		</Alert>
	{/if}

	{#if form.ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">{form.ccrBlock.message}</Alert>
	{/if}

	{#if form.hitsMinDebtFloor}
		<Alert variant="warning" title="Below the minimum debt">
			An open loan must keep at least {MIN_DEBT_BOLD.toLocaleString()} BOLD of debt, so this target can't
			be reached. Lower the leverage less, or close the position entirely from the Close Loan tab.
		</Alert>
	{/if}

	{#if !wallet.isConnected}
		<ConnectWalletButton />
	{:else}
		<Button
			variant="primary"
			size="lg"
			disabled={!form.isValid || submit.isSubmitting}
			onclick={handleAdjust}
		>
			{#if submit.isSubmitting}
				Processing...
			{:else if form.hasSignificantChange && form.quote.loading && !form.currentQuote}
				Quoting...
			{:else if !form.hasSignificantChange || form.raisesLtv}
				Adjust Leverage
			{:else if form.isIncreasing}
				Increase to {(form.projectedLeverage ?? form.targetLeverage).toFixed(1)}x
			{:else}
				Decrease to {(form.projectedLeverage ?? form.targetLeverage).toFixed(1)}x
			{/if}
		</Button>
	{/if}
</div>

<style>
	.leverage-container {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.current-leverage {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.current-leverage .value {
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
	}

	.leverage-adjust {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.adjust-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.adjust-header .value {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
		color: var(--color-primary);
	}

	.leverage-range {
		display: flex;
		justify-content: space-between;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.projection {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
		padding: var(--space-24);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.projection-title {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.projection-note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.projection-rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}
</style>
