<script lang="ts">
	import { RiskAcknowledgment, LiquidationPriceInput } from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Slider, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, troves, safetyMode } from '#lib/stores/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import {
		txContext,
		describeFlowStartError,
		getUpdateLeverageFlowDefinition,
		predictAdjustTroveUpfrontFee,
		type UpdateLeverageRequest
	} from '#lib/transactions/index.js';
	import { getMaxLeverageFactor, calculateLeverageFromPosition } from '#lib/utils/leverage.js';
	import {
		quoteLeverageChange,
		InsufficientLiquidityError,
		type LeverageChangeQuote
	} from '#lib/leverage/index.js';
	import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
	import {
		getBranchMCR,
		getLoanDetails,
		getLiquidationPrice,
		getPositionRisk,
		toRiskBadgeLevel,
		requiresRiskAcknowledgment,
		batchCollateralRatioMessage
	} from '#lib/utils/risk.js';
	import {
		MIN_DEBT_BOLD,
		meetsMinDebt,
		meetsMinCollateralRatio
	} from '#lib/validation/position.js';
	import { toFloat } from '#lib/utils/decimal.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { ccrRestriction } from '#lib/utils/ccr.js';
	import { formatNumber } from '#lib/utils/format.js';
	import { maxUint256 } from 'viem';
	import { poll } from '#lib/utils/poll.js';

	const E18 = 10n ** 18n;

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

	// The position in wei, from the trove itself rather than the display
	// floats, and the oracle's price as it was read (18 decimals, not rebuilt
	// from the display float), to size the flash loan
	const collWei = $derived(trove?.deposit ?? 0n);
	const debtWei = $derived(trove?.debt ?? 0n);
	const priceWei = $derived(prices.getRawPrice(loan.collateralSymbol as CollateralSymbol) ?? null);

	// Current position values
	const currentLeverage = $derived(
		hasPrice && loan.collateralAmount > 0 && loan.debtAmount > 0
			? calculateLeverageFromPosition(loan.collateralAmount, loan.debtAmount, collateralPrice)
			: 1
	);

	// Form state
	let targetLeverage = $state(2.0);
	let isSubmitting = $state(false);
	// startFlow builds the steps before the modal opens, so a failure there
	// has nowhere else to be reported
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
	const minCollRatio = $derived(getBranchMCR(loan.branchId));
	const maxLeverage = $derived(getMaxLeverageFactor(minCollRatio));

	// Calculate projected values
	const leverageChange = $derived(targetLeverage - currentLeverage);
	const isIncreasing = $derived(leverageChange > 0);
	const isDecreasing = $derived(leverageChange < 0);
	const direction = $derived<'up' | 'down'>(isIncreasing ? 'up' : 'down');

	// The collateral to flash-loan and swap. The target keeps the position's
	// equity (collateral value less debt) at the oracle price, so the target
	// collateral is leverage × equity / price. The slider moves in 0.1 steps,
	// which scale to bigint exactly through tenths.
	const flashLoanAmount = $derived.by(() => {
		if (priceWei === null || priceWei === 0n) return 0n;
		const equity = (collWei * priceWei) / E18 - debtWei;
		if (equity <= 0n) return 0n;
		const leverage = BigInt(Math.round(targetLeverage * 10)) * 10n ** 17n;
		const targetColl = (leverage * equity) / priceWei;
		return targetColl > collWei ? targetColl - collWei : collWei - targetColl;
	});

	// Only a trove whose receiver is the leverage zapper can be levered (the
	// layout reads it); leverUp/DownTrove revert for any other
	const leverable = $derived(ctx.leverable);

	// A redemption that pushed debt under MIN_DEBT leaves the trove zombie, and
	// both lever directions adjust the trove under the flash loan — which
	// reverts TroveNotActive until the debt is restored.
	const isZombie = $derived(trove?.isZombie === true);

	// The layout hides this tab for a trove the zapper can't lever and for a
	// zombie one, but that doesn't cover a direct URL, a reload, or a
	// redemption landing while the page is already open — so gate submission
	// here too.
	const canAdjust = $derived(leverable === true && !isZombie);

	const hasSignificantChange = $derived(Math.abs(leverageChange) >= 0.1);

	// The DEX quote for the swap, taken as the slider moves. The debt moves by
	// the quoted BOLD, not by the oracle value of the collateral: the pool's
	// price and depth decide it. Each quote carries the loan and the change it
	// was taken for, and only one that still matches is submitted, so nothing
	// read after an await can pair one loan's flash loan with another's.
	type FormQuote = LeverageChangeQuote & {
		branchId: BranchId;
		troveId: string;
		direction: 'up' | 'down';
		flashLoanAmount: bigint;
	};
	const quote = new AsyncValue<FormQuote>(
		() => {
			const bid = loan.branchId;
			const tid = loan.troveId;
			const dir = direction;
			const amount = flashLoanAmount;
			if (!canAdjust || !hasSignificantChange || amount === 0n) return null;
			return async () => ({
				...(await quoteLeverageChange(dir, amount, bid)),
				branchId: bid,
				troveId: tid,
				direction: dir,
				flashLoanAmount: amount
			});
		},
		{ label: 'quote the leverage swap', debounce: 400 }
	);

	// The quote is padded by 0.05% slippage, which a moving pool uses up in
	// minutes; a stale one fails its simulation at submit
	const QUOTE_REFRESH_MS = 30_000;
	$effect(() => poll(() => quote.refresh(), QUOTE_REFRESH_MS));

	const currentQuote = $derived.by(() => {
		const q = quote.current;
		return q &&
			q.branchId === loan.branchId &&
			q.troveId === loan.troveId &&
			q.direction === direction &&
			q.flashLoanAmount === flashLoanAmount
			? q
			: null;
	});
	const noLiquidity = $derived(quote.error instanceof InsufficientLiquidityError);
	const quoteUnavailable = $derived(quote.failed && quote.current === null && !noLiquidity);
	// The oracle figures stand in until the quote is in
	const isEstimate = $derived(currentQuote === null);

	// Levering up adds debt, which is charged an upfront fee
	const upfrontFee = new AsyncValue(
		() => {
			const q = currentQuote;
			if (!q || q.direction !== 'up') return null;
			const { branchId: bid, troveId: tid, boldAmount } = q;
			return () => predictAdjustTroveUpfrontFee(bid, BigInt(tid), boldAmount);
		},
		{ label: 'predict upfront fee', debounce: 300, keepWhileLoading: true }
	);

	// Where the position lands. Levering up borrows the quoted BOLD plus the
	// fee; levering down repays at least the quoted BOLD, so this is the most
	// debt it can leave.
	const projectedCollWei = $derived(
		isIncreasing ? collWei + flashLoanAmount : collWei - flashLoanAmount
	);
	const rawProjectedDebtWei = $derived.by(() => {
		if (currentQuote) {
			return currentQuote.direction === 'up'
				? debtWei + currentQuote.boldAmount + (upfrontFee.current ?? 0n)
				: debtWei - currentQuote.boldAmount;
		}
		if (priceWei === null) return debtWei;
		const value = (flashLoanAmount * priceWei) / E18;
		return isIncreasing ? debtWei + value : debtWei - value;
	});
	const projectedDeposit = $derived(toFloat(projectedCollWei));
	const rawProjectedDebt = $derived(toFloat(rawProjectedDebtWei));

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
	const projectedRisk = $derived.by(() => {
		const risk = getPositionRisk(projectedDeposit, projectedDebt, livePrice, loan.branchId);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});
	const projectedLiquidationPrice = $derived(
		getLiquidationPrice(projectedDeposit, projectedDebt, minCollRatio)
	);
	// The debt the preview shows: exact, or the floor a lever down stops at
	const projectedDebtValue = $derived(hitsMinDebtFloor ? MIN_DEBT_BOLD : rawProjectedDebtWei);

	// Where the position stands now, for the before side of the preview
	const currentLtv = $derived(
		hasPrice && loan.collateralAmount > 0
			? loan.debtAmount / (loan.collateralAmount * collateralPrice)
			: null
	);
	const currentLiquidationPrice = $derived(
		getLiquidationPrice(loan.collateralAmount, loan.debtAmount, minCollRatio)
	);
	const currentRisk = $derived.by(() => {
		const risk = getPositionRisk(loan.collateralAmount, loan.debtAmount, livePrice, loan.branchId);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});

	// Levering up asks for the same acknowledgment as opening at that risk,
	// and is blocked past the liquidation threshold. Levering down only
	// lowers the risk, so it is never held back for it.
	const status = $derived(
		isIncreasing
			? getLoanDetails(
					projectedDeposit || null,
					projectedDebt || null,
					loan.interestRate || null,
					minCollRatio,
					livePrice
				).status
			: null
	);
	let acknowledged = $state(false);

	// A trove in a batch is held to MCR + BCR after any adjustment, in either
	// direction. The slider's maximum already stops at or under it (the 91.67%
	// at-risk cap), but the quote and the fee can carry the debt past it.
	const isInBatch = $derived(trove?.isInBatch === true);
	const belowBatchFloor = $derived(
		isInBatch &&
			hasPrice &&
			hasSignificantChange &&
			projectedDebt > 0 &&
			!meetsMinCollateralRatio(
				projectedDeposit * collateralPrice,
				projectedDebt,
				loan.branchId,
				true
			)
	);

	// The branch's collateral-ratio rules, judged on the quote (:1409). In
	// Safety Mode a lever up borrows, which is refused unless it brings the
	// branch back to CCR (it never does: the new debt is worth about as much
	// as the collateral it buys). A lever down sells collateral to repay, and
	// is refused unless the sale returns at least the collateral's oracle
	// value; it is judged on the quote's least return, the worst case the
	// contract can see. In normal mode, nothing may push the branch under CCR.
	const ccrBlock = $derived.by(() => {
		const q = currentQuote;
		if (!q || !hasSignificantChange) return null;
		const totals = safetyMode.getBranchTotals(loan.branchId);
		return q.direction === 'up'
			? ccrRestriction('adjust', totals, {
					collIncrease: q.flashLoanAmount,
					debtIncrease: q.boldAmount,
					upfrontFee: upfrontFee.current ?? 0n
				})
			: ccrRestriction(
					'adjust',
					totals,
					{ collDecrease: q.flashLoanAmount, debtDecrease: q.boldAmount },
					{ swap: true }
				);
	});

	// Validation
	const isValidAdjustment = $derived(
		wallet.isConnected &&
			// The flash loan is sized from the loan's debt and collateral
			ctx.liveFigures &&
			canAdjust &&
			hasPrice &&
			hasSignificantChange &&
			currentQuote !== null &&
			!hitsMinDebtFloor &&
			targetLeverage >= 1 &&
			targetLeverage <= maxLeverage &&
			(!requiresRiskAcknowledgment(status) || acknowledged) &&
			status !== 'liquidatable' &&
			status !== 'underwater' &&
			!belowBatchFloor &&
			ccrBlock === null
	);

	async function handleAdjust() {
		// The quote on screen, taken for this loan and this change. There is
		// no await between reading it and starting the flow.
		const q = currentQuote;
		if (!wallet.address || !isValidAdjustment || !trove || !q) return;

		isSubmitting = true;
		startError = null;
		try {
			const request: UpdateLeverageRequest =
				q.direction === 'up'
					? {
							flowId: 'updateLeverage',
							account: wallet.address,
							branchId: q.branchId,
							troveId: q.troveId,
							direction: 'up',
							flashLoanAmount: q.flashLoanAmount,
							// Borrow enough BOLD to buy the flash-loaned collateral
							boldAmount: q.boldAmount,
							// Upstream parity (MAX_UPFRONT_FEE): a fixed cap causes
							// spurious UpfrontFeeTooHigh reverts on large adjustments
							maxUpfrontFee: maxUint256
						}
					: {
							flowId: 'updateLeverage',
							account: wallet.address,
							branchId: q.branchId,
							troveId: q.troveId,
							direction: 'down',
							flashLoanAmount: q.flashLoanAmount,
							// Sell the flash-loaned collateral for at least this much BOLD
							minBoldAmount: q.boldAmount
						};
			const flowDef = getUpdateLeverageFlowDefinition(request);
			const symbol = loan.collateralSymbol;
			await txContext.startFlow(request, flowDef, {
				// The figures this quote signs, once more before the wallet. A
				// lever down repays at least the quoted BOLD, so its debt is a
				// ceiling.
				review: [
					{
						label: 'Collateral',
						value: `${formatNumber(loan.collateralAmount, 4)} → ${formatNumber(projectedDeposit, 4)} ${symbol}`
					},
					{
						label: q.direction === 'up' ? 'Debt' : 'Debt, at most',
						value: `${formatNumber(loan.debtAmount)} → ${formatNumber(projectedDebt)} BOLD`
					},
					{ label: 'Price impact', value: `${formatNumber(q.priceImpact * 100)}%` },
					{ label: 'Loan to value', value: `${formatNumber(projectedLtv * 100, 1)}%` },
					{
						label: 'Liquidation price',
						value:
							projectedLiquidationPrice === null
								? '—'
								: `$${formatNumber(projectedLiquidationPrice)}`
					}
				],
				// Re-read the position on-chain after a confirmed change, Retry
				// included; the subgraph would still be serving the
				// pre-transaction figures. The slider then follows the new
				// leverage again.
				onSuccess: () => {
					userAdjusted = false;
					acknowledged = false;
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
			ariaLabel="Target leverage"
			valueText="{targetLeverage.toFixed(1)}x"
			onchange={() => (userAdjusted = true)}
			min={1}
			max={maxLeverage}
			step={0.1}
			showRange={false}
		/>
		<div class="leverage-range">
			<span>1x (No leverage)</span>
			<span>{maxLeverage.toFixed(1)}x (Max)</span>
		</div>
		<LiquidationPriceInput
			liquidationPrice={hasPrice ? projectedLiquidationPrice : null}
			collPrice={livePrice}
			{minCollRatio}
			minLeverage={1}
			{maxLeverage}
			onleverage={(value) => {
				targetLeverage = value;
				userAdjusted = true;
			}}
		/>
	</div>

	{#if trove && isZombie}
		<Alert variant="warning" title="Loan redeemed below the minimum">
			A redemption took this loan's debt under 2,000 BOLD, so the protocol treats it as inactive and
			rejects the adjustment leverage changes rely on. On the Update Loan tab, borrow enough to
			bring the debt back to at least 2,000 BOLD, or close the loan.
		</Alert>
	{:else if trove && leverable === false}
		<Alert variant="info" title="Leverage not available for this loan">
			Leverage changes go through the app's leverage zapper, which can only act on loans a zapper
			opened. This one was opened another way, directly on the protocol for instance. Use the Update
			Loan tab to add or remove collateral and debt.
		</Alert>
	{:else if trove && ctx.leverableFailed}
		<Alert variant="warning" title="Couldn't check this loan">
			Couldn't check whether the leverage zapper can act on this loan.
			<Button variant="secondary" size="sm" onclick={() => ctx.retryLeverable()}>Retry</Button>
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

			{#if isEstimate}
				<p class="projection-note">
					Estimated at the oracle price until the swap is quoted. The change uses what the exchange
					quotes.
				</p>
			{/if}

			<div class="projection-rows">
				<ValueUpdate label="Leverage">
					{#snippet before()}
						<Amount value={currentLeverage} decimals={1} suffix="x" />
					{/snippet}
					{#snippet after()}
						<Amount value={targetLeverage} decimals={1} suffix="x" />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="Collateral">
					{#snippet before()}
						<Amount value={collWei} decimals={4} suffix={' ' + loan.collateralSymbol} />
					{/snippet}
					{#snippet after()}
						<Amount value={projectedCollWei} decimals={4} suffix={' ' + loan.collateralSymbol} />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate
					label={isEstimate ? 'Debt (estimate)' : isDecreasing ? 'Debt, at most' : 'Debt'}
				>
					{#snippet before()}
						<Amount value={debtWei} decimals={2} suffix=" BOLD" />
					{/snippet}
					{#snippet after()}
						<Amount value={projectedDebtValue} decimals={2} suffix=" BOLD" />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="LTV">
					{#snippet before()}
						<Amount value={currentLtv === null ? null : currentLtv * 100} decimals={1} suffix="%" />
					{/snippet}
					{#snippet after()}
						<Amount value={projectedLtv * 100} decimals={1} suffix="%" />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="Liquidation Price">
					{#snippet before()}
						<Amount value={currentLiquidationPrice} prefix="$" decimals={2} />
					{/snippet}
					{#snippet after()}
						<Amount value={projectedLiquidationPrice} prefix="$" decimals={2} />
					{/snippet}
				</ValueUpdate>
				<ValueUpdate label="Risk Level">
					{#snippet before()}
						{#if currentRisk !== null}
							<RiskBadge level={currentRisk} kind="liquidation" brief />
						{:else}
							—
						{/if}
					{/snippet}
					{#snippet after()}
						{#if projectedRisk !== null}
							<RiskBadge level={projectedRisk} kind="liquidation" brief />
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
							value={currentQuote ? currentQuote.priceImpact * 100 : null}
							decimals={2}
							suffix="%"
						/>
					{/snippet}
				</ValueUpdate>
			</div>
		</div>
	{/if}

	{#if noLiquidity && hasSignificantChange}
		<Alert variant="error" title="Not enough liquidity">
			Not enough liquidity for this size. The exchange can't fill the swap, so choose a smaller
			change.
		</Alert>
	{:else if quoteUnavailable && hasSignificantChange}
		<Alert variant="warning" title="Quote unavailable">
			The swap couldn't be quoted, so the change can't be made yet. The quote is retried every 30
			seconds.
		</Alert>
	{/if}

	<!-- Liquidation-risk acknowledgment gate -->
	{#if hasSignificantChange}
		<RiskAcknowledgment {status} bind:acknowledged />
	{/if}

	{#if belowBatchFloor && status !== 'liquidatable' && status !== 'underwater'}
		<Alert variant="error" title="Not enough collateral for a batch">
			{batchCollateralRatioMessage(loan.branchId)}
		</Alert>
	{/if}

	{#if ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">{ccrBlock.message}</Alert>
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
			{:else if hasSignificantChange && quote.loading && !currentQuote}
				Quoting...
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
