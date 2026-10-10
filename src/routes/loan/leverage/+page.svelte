<script lang="ts">
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, RiskBadge } from '#lib/components/display/index.js';
	import { Button, Slider, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, troves } from '#lib/stores/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import {
		txContext,
		describeFlowStartError,
		getUpdateLeverageFlowDefinition,
		type UpdateLeverageRequest
	} from '#lib/transactions/index.js';
	import {
		getMaxLeverageFactor,
		getLiquidationRisk,
		calculateLeverageFromPosition,
		type RiskLevel
	} from '#lib/utils/leverage.js';
	import { getBoldAmountForCollateral, getBoldAmountFromCollateral } from '#lib/leverage/index.js';
	import type { CollateralSymbol } from '#lib/types/index.js';
	import { BRANCH_MCR } from '#lib/utils/risk.js';
	import { MIN_DEBT_BOLD, meetsMinDebt } from '#lib/validation/position.js';
	import { parseEther, maxUint256 } from 'viem';

	// Keep the context object intact — destructuring its getters once would
	// freeze trove/loan at mount time, before troves load
	const ctx = getLoanContext();
	const trove = $derived(ctx.trove);
	const loan = $derived(ctx.loan);

	// Get price from store; leverage math is meaningless without it, so
	// adjustments are disabled until a live price is available
	const livePrice = $derived(prices.getPrice(loan.collateralSymbol as CollateralSymbol) ?? null);
	const hasPrice = $derived(livePrice !== null);
	const collateralPrice = $derived(livePrice ?? 0);

	// Current position values
	const currentLeverage = $derived(
		hasPrice && loan.collateralAmount > 0 && loan.debtAmount > 0
			? calculateLeverageFromPosition(loan.collateralAmount, loan.debtAmount, collateralPrice)
			: 1
	);

	// Form state
	let targetLeverage = $state(2.0);
	let isSubmitting = $state(false);
	// The DEX quote that sizes the BOLD leg runs before startFlow opens the tx
	// modal, so a failed quote has nowhere else to be reported.
	let startError = $state<string | null>(null);
	let userAdjusted = $state(false);

	// Track the slider to the current position until the user touches it —
	// currentLeverage keeps updating with every price refresh, and snapping
	// the slider back would discard the user's chosen target
	$effect(() => {
		if (!userAdjusted && currentLeverage > 1 && Number.isFinite(currentLeverage)) {
			targetLeverage = Math.round(currentLeverage * 10) / 10;
		}
	});

	// Min collateral ratio from the shared branch map (default 110%)
	const minCollRatio = $derived(BRANCH_MCR[loan.branchId] ?? 1.1);
	const maxLeverage = $derived(getMaxLeverageFactor(minCollRatio));

	// Calculate projected values
	const leverageChange = $derived(targetLeverage - currentLeverage);
	const isIncreasing = $derived(leverageChange > 0);
	const isDecreasing = $derived(leverageChange < 0);

	// Projected debt after leverage change
	const projectedDeposit = $derived(loan.collateralAmount * (targetLeverage / currentLeverage));
	const rawProjectedDebt = $derived(
		projectedDeposit > 0
			? (projectedDeposit - loan.collateralAmount / currentLeverage) * collateralPrice
			: 0
	);

	// BorrowerOperations caps a repayment at `entireDebt - MIN_DEBT` instead of
	// reverting (`if (debtDecrease > maxRepayment) debtDecrease = maxRepayment`),
	// so a lever-down past the floor silently lands at 2,000 BOLD. Previewing
	// the unclamped figure promises a debt-free position the transaction will
	// not deliver — at 1x it reads as exactly 0 debt and 0% LTV.
	const hitsMinDebtFloor = $derived(isDecreasing && !meetsMinDebt(rawProjectedDebt));
	const projectedDebt = $derived(hitsMinDebtFloor ? MIN_DEBT_BOLD : rawProjectedDebt);

	// Projected LTV and risk
	const projectedLtv = $derived(
		projectedDeposit * collateralPrice > 0
			? projectedDebt / (projectedDeposit * collateralPrice)
			: 0
	);
	const projectedRisk = $derived<RiskLevel>(getLiquidationRisk(projectedLtv, 1 / minCollRatio));

	// Only positions opened via the leverage zapper can be lever-adjusted; the
	// zapper is not the manager of a plain borrow trove, so leverUp/DownTrove
	// would revert.
	const isLeveraged = $derived(trove?.mightBeLeveraged ?? false);

	// A redemption that pushed debt under MIN_DEBT leaves the trove zombie, and
	// both lever directions adjust the trove under the flash loan — which
	// reverts TroveNotActive until the debt is restored.
	const isZombie = $derived(trove?.isZombie === true);

	// The layout hides this tab for a plain borrow trove and for a zombie one,
	// but that doesn't cover a direct URL, a reload, or a redemption landing
	// while the page is already open — so gate submission here too.
	const canAdjust = $derived(isLeveraged && !isZombie);

	// Validation
	const hasSignificantChange = $derived(Math.abs(leverageChange) >= 0.1);
	const isValidAdjustment = $derived(
		wallet.isConnected &&
			canAdjust &&
			hasPrice &&
			hasSignificantChange &&
			!hitsMinDebtFloor &&
			targetLeverage >= 1 &&
			targetLeverage <= maxLeverage
	);

	async function handleAdjust() {
		if (!wallet.address || !isValidAdjustment || !trove) return;

		isSubmitting = true;
		startError = null;
		try {
			// The zapper flash-loans the collateral delta directly; size the BOLD
			// leg from a live DEX quote (ExchangeHelpersV2) rather than the oracle
			// price, so an AMM that has drifted from the oracle can't make the
			// swap revert or over/under-borrow. The quote helpers apply slippage.
			const collateralDelta = Math.abs(projectedDeposit - loan.collateralAmount);
			const flashLoanAmount = parseEther(collateralDelta.toFixed(18));

			let request: UpdateLeverageRequest;
			if (isIncreasing) {
				// Borrow enough BOLD to buy the flash-loaned collateral (+ slippage)
				const boldAmount = await getBoldAmountForCollateral(flashLoanAmount, loan.branchId, true);
				request = {
					flowId: 'updateLeverage',
					account: wallet.address,
					branchId: loan.branchId,
					troveId: loan.troveId,
					direction: 'up',
					flashLoanAmount,
					boldAmount,
					// Upstream parity (MAX_UPFRONT_FEE): a fixed cap causes
					// spurious UpfrontFeeTooHigh reverts on large adjustments
					maxUpfrontFee: maxUint256
				};
			} else {
				// Sell the flash-loaned collateral for at least this much BOLD (- slippage)
				const minBoldAmount = await getBoldAmountFromCollateral(
					flashLoanAmount,
					loan.branchId,
					true
				);
				request = {
					flowId: 'updateLeverage',
					account: wallet.address,
					branchId: loan.branchId,
					troveId: loan.troveId,
					direction: 'down',
					flashLoanAmount,
					minBoldAmount
				};
			}
			const flowDef = getUpdateLeverageFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				// Re-read the position on-chain after a confirmed change, Retry
				// included; the subgraph would still be serving the
				// pre-transaction figures. The slider then follows the new
				// leverage again.
				onSuccess: () => {
					userAdjusted = false;
					return troves.fetchLiveData();
				}
			});
		} catch (error) {
			console.error('Failed to adjust leverage:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<div class="leverage-container">
	{#if startError}
		<Alert variant="error" title="Transaction not started">{startError}</Alert>
	{/if}

	<div class="current-leverage">
		<span class="label">Current Leverage</span>
		<span class="value"
			>{#if hasPrice}{currentLeverage.toFixed(1)}x{:else}—{/if}</span
		>
	</div>

	<div class="leverage-adjust">
		<div class="adjust-header">
			<span class="label">Target Leverage</span>
			<span class="value">{targetLeverage.toFixed(1)}x</span>
		</div>
		<Slider
			bind:value={targetLeverage}
			onchange={() => (userAdjusted = true)}
			min={1}
			max={maxLeverage}
			step={0.1}
		/>
		<div class="leverage-range">
			<span>1x (No leverage)</span>
			<span>{maxLeverage.toFixed(1)}x (Max)</span>
		</div>
	</div>

	{#if trove && isZombie}
		<Alert variant="warning" title="Loan redeemed below the minimum">
			A redemption took this loan's debt under 2,000 BOLD, so the protocol treats it as inactive and
			rejects the adjustment leverage changes rely on. Add debt or collateral on the Update Loan tab
			first, then come back.
		</Alert>
	{:else if trove && !isLeveraged}
		<Alert variant="info" title="Not a leveraged position">
			Leverage adjustments are only available for positions opened through Multiply. Use the Update
			Loan tab to add or remove collateral and debt on this position.
		</Alert>
	{/if}

	{#if !hasPrice}
		<Alert variant="warning" title="Price Unavailable">
			The live collateral price could not be fetched. Leverage adjustments are disabled until it is
			available, as all projections depend on it.
		</Alert>
	{/if}

	{#if hasSignificantChange && hasPrice}
		<div class="projection">
			<h4 class="projection-title">
				{isIncreasing ? 'Increasing' : 'Decreasing'} Leverage
			</h4>

			{#if isIncreasing}
				<Alert variant="warning" title="Leverage Increase">
					Increasing leverage will borrow more BOLD and buy additional collateral. This increases
					your exposure and liquidation risk.
				</Alert>
			{:else}
				<Alert variant="info" title="Leverage Decrease">
					Decreasing leverage will sell some collateral to repay BOLD debt. This reduces your
					exposure and liquidation risk.
				</Alert>
			{/if}

			<div class="projection-stats">
				<div class="stat">
					<span class="stat-label">Projected Collateral</span>
					<span class="stat-value">
						<Amount value={projectedDeposit} decimals={4} />
						{loan.collateralSymbol}
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Projected Debt</span>
					<span class="stat-value">
						<Amount value={projectedDebt} decimals={2} /> BOLD
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Projected LTV</span>
					<span class="stat-value">
						<Amount value={projectedLtv * 100} decimals={1} suffix="%" />
					</span>
				</div>
				<div class="stat">
					<span class="stat-label">Risk Level</span>
					<!-- RiskBadge has no 'liquidatable' level — map to its severest -->
					<RiskBadge
						level={projectedRisk === 'liquidatable' ? 'critical' : projectedRisk}
						showLabel
					/>
				</div>
			</div>
		</div>
	{/if}

	{#if hitsMinDebtFloor}
		<Alert variant="warning" title="Below the minimum debt">
			An open loan must keep at least {MIN_DEBT_BOLD.toLocaleString()} BOLD of debt, so this target can't
			be reached. Lower the leverage less, or close the position entirely from the Close Loan tab.
		</Alert>
	{/if}

	{#if !wallet.isConnected}
		<Button variant="primary" size="lg" onclick={() => wallet.connect()}>Connect Wallet</Button>
	{:else}
		<Button
			variant="primary"
			size="lg"
			disabled={!isValidAdjustment || isSubmitting}
			onclick={handleAdjust}
		>
			{#if isSubmitting}
				Processing...
			{:else if !hasSignificantChange}
				Adjust Leverage
			{:else if isIncreasing}
				Increase to {targetLeverage.toFixed(1)}x
			{:else}
				Decrease to {targetLeverage.toFixed(1)}x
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

	.projection-stats {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: var(--space-16);
	}

	.stat {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.stat-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.stat-value {
		font-weight: var(--weight-medium);
	}
</style>
