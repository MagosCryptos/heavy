<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { RedemptionInfo } from '#lib/components/redemption/index.js';
	import {
		AmountInput,
		InterestRateField,
		CollateralSelector,
		RiskAcknowledgment
	} from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, StalePriceNote } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, shutdown, liquityStats, safetyMode } from '#lib/stores/index.js';
	import {
		txContext,
		FlowAction,
		getOpenBorrowFlowDefinition,
		predictOpenUpfrontFeeFor,
		type OpenBorrowRequest
	} from '#lib/transactions/index.js';
	import { CollateralDeposit, RateChoice } from '#lib/forms/openLoan.svelte.js';
	import { findBranch } from '#lib/web3/env.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { maxUint256 } from 'viem';
	import type { CollateralSymbol } from '#lib/types/index.js';
	import {
		getBranchMCR,
		getLoanDetails,
		getLiquidationPrice,
		getLtv,
		getPositionRisk,
		toRiskBadgeLevel,
		riskAllowsSubmit,
		isPastLiquidation,
		batchCollateralRatioMessage
	} from '#lib/utils/risk.js';
	import { meetsMinDebt, isBelowBatchFloor } from '#lib/validation/position.js';
	import { ccrRestriction } from '#lib/utils/ccr.js';
	import { GAS_DEPOSIT_MESSAGE } from '#lib/validation/balance.js';
	import {
		parseDecimal,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';

	const collateral = $derived(page.params.collateral?.toUpperCase() ?? 'ETH');

	const branchId = $derived(findBranch(collateral)?.id ?? 0);

	// An unknown collateral param would otherwise fall through to branch 0 (ETH)
	// while the form still shows the bogus symbol — redirect to the ETH form.
	$effect(() => {
		if (!findBranch(collateral)) {
			goto(resolve('borrow/eth/'), { replace: true });
		}
	});

	// Opening a trove reverts on-chain on a shutdown branch
	const isShutdown = $derived(shutdown.isBranchShutdown(branchId));

	// The collateral picker shows each branch's average rate from the stats
	// API, which only the dashboard loads on its own
	onMount(() => liquityStats.ensureLoaded());

	// Form state
	const deposit = new CollateralDeposit({ branchId: () => branchId, symbol: () => collateral });
	let borrowAmount = $state('');
	const rate = new RateChoice();
	const submit = new FlowAction();

	// Real price from the price feed — without it the risk preview would be
	// fiction, so opening is disabled until a live price is available
	const collateralPrice = $derived(
		prices.formattedPrices[collateral as keyof typeof prices.formattedPrices] ?? null
	);
	const hasPrice = $derived(collateralPrice !== null);

	// What the user typed, parsed exactly; null when a field isn't a number.
	// Validation and calldata use these; the floats below are for display.
	const borrowWei = $derived(parseDecimal(borrowAmount));
	const borrowValue = $derived(borrowWei === null ? 0 : toFloat(borrowWei));

	// Calculations
	const depositValue = $derived(collateralPrice !== null ? deposit.number * collateralPrice : null);
	// Debt in wei for the interest-rate readouts
	const borrowDebtWei = $derived(borrowWei ?? 0n);

	// Predicted one-time upfront fee (~7 days of interest, charged on open),
	// read from HintHelpers. Display-only — the on-chain maxUpfrontFee stays
	// maxUint256, matching the reference frontend. Debounced so keystrokes
	// don't spam the RPC, and null whenever a prediction isn't available so it
	// never blocks submission.
	const upfrontFee = new AsyncValue(
		() => {
			const debt = borrowDebtWei;
			const fraction = rate.fraction;
			const bid = branchId;
			// Delegating joins a batch, which the plain predictor doesn't model —
			// pass the manager so the batch-aware predictor is used instead.
			const batch = rate.batchManager;
			if (!meetsMinDebt(borrowValue) || fraction === null || fraction === 0n) return null;
			return () => predictOpenUpfrontFeeFor(bid, debt, fraction, batch);
		},
		{ label: 'predict upfront fee', debounce: 300, keepWhileLoading: true }
	);

	// The trove's debt: the borrowed BOLD plus the upfront fee, which is what
	// the protocol checks the collateral ratio against
	const debtValue = $derived(
		borrowValue + (upfrontFee.current === null ? 0 : toFloat(upfrontFee.current))
	);
	// Nothing to assess until a deposit is typed. A deposit of 0 against debt
	// is liquidatable, not "low".
	const hasDeposit = $derived(deposit.wei !== null);
	const mcr = $derived(getBranchMCR(branchId));
	const ltv = $derived.by(() => {
		const fraction =
			collateralPrice !== null ? getLtv(deposit.number, debtValue, collateralPrice) : null;
		return fraction === null ? null : fraction * 100;
	});
	// null without a deposit and a debt: shown as —, not as a price of $0.00
	const liquidationPrice = $derived(getLiquidationPrice(deposit.number, debtValue, mcr));
	const riskLevel = $derived.by(() => {
		if (!hasDeposit) return null;
		const risk = getPositionRisk(deposit.number, debtValue, collateralPrice, branchId);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});

	// Protocol-correct loan status (healthy / at-risk / liquidatable /
	// underwater) from the shared risk model — drives the acknowledgment gate
	// below and mirrors the reference frontend's agreeToLiquidationRisk flow.
	const loanDetails = $derived(
		getLoanDetails({
			deposit: hasDeposit ? deposit.number : null,
			debt: debtValue || null,
			interestRate: rate.percent || null,
			minCollRatio: mcr,
			collPrice: collateralPrice
		})
	);
	const status = $derived(loanDetails.status);
	let acknowledged = $state(false);

	// Delegating opens the trove into a batch, which the protocol holds to
	// MCR + BCR rather than MCR (ICRBelowMCRPlusBCR). Liquidation is still at
	// MCR, so this is a floor of its own, not a risk level.
	const belowBatchFloor = $derived(
		isBelowBatchFloor(rate.mode === 'delegate', depositValue, debtValue, branchId)
	);

	// A new loan must leave the branch's collateral ratio at CCR or above, in
	// Safety Mode too (BorrowerOperations :360). Without a fee prediction yet,
	// the loan is judged without it; the simulation is the backstop.
	const ccrBlock = $derived(
		deposit.wei !== null && deposit.wei > 0n && borrowWei !== null && borrowWei > 0n
			? ccrRestriction('open', safetyMode.getBranchTotals(branchId), {
					collIncrease: deposit.wei,
					debtIncrease: borrowWei,
					upfrontFee: upfrontFee.current ?? 0n
				})
			: null
	);

	// Validation
	const isValidForm = $derived(
		wallet.isConnected &&
			!isShutdown &&
			hasPrice &&
			deposit.wei !== null &&
			deposit.wei > 0n &&
			deposit.error === '' &&
			!deposit.lacksGasDeposit &&
			borrowWei !== null &&
			meetsMinDebt(borrowValue) &&
			// Manual mode validates the typed rate; delegate mode requires a selection.
			rate.isValid &&
			// Require an explicit acknowledgment for an at-risk open, and block
			// outright when the position would be liquidatable or underwater
			riskAllowsSubmit(status, acknowledged) &&
			!belowBatchFloor &&
			ccrBlock === null
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();

		const account = wallet.address;
		if (!account || !isValidForm || isShutdown) return;
		const collateralAmount = deposit.wei;
		if (collateralAmount === null || borrowWei === null) return;
		// Manual mode was validated above. Delegating, the flow sends a zero
		// rate on-chain and takes the batch's own for the insertion hints.
		const interestRateBn = rate.fraction ?? 0n;

		await submit.run('borrow', async () => {
			const request: OpenBorrowRequest = {
				flowId: 'openBorrow',
				account,
				branchId,
				collateralAmount,
				borrowAmount: borrowWei,
				interestRate: interestRateBn,
				maxUpfrontFee: maxUint256,
				batchManager: rate.batchManager ?? undefined
			};

			const flowDef = getOpenBorrowFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				// The amounts stayed in the form after the loan opened, one click
				// away from opening a second one
				onSuccess: () => {
					deposit.reset();
					borrowAmount = '';
					acknowledged = false;
				}
			});
		});
	}
</script>

<Screen
	title="Borrow BOLD"
	documentTitle="Borrow BOLD with {collateral}"
	subtitle="Deposit collateral and borrow BOLD stablecoin"
>
	<form class="borrow-form" onsubmit={handleSubmit}>
		{#if submit.error}
			<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
		{/if}

		<!-- Collateral Selection -->
		<CollateralSelector
			value={collateral}
			label="Select Collateral"
			onchange={(symbol) => goto(resolve(`borrow/${symbol.toLowerCase()}/`))}
		/>

		<!-- Deposit Amount -->
		<AmountInput
			bind:value={deposit.amount}
			symbol={collateral}
			label="Deposit Collateral"
			secondaryValue={depositValue !== null && depositValue > 0
				? `$${depositValue.toLocaleString()}`
				: ''}
			maxValue={deposit.max}
			placeholder="0.00"
			error={deposit.error}
		/>

		<!-- Borrow Amount -->
		<AmountInput
			bind:value={borrowAmount}
			symbol="BOLD"
			label="Borrow BOLD"
			secondaryValue=""
			placeholder="0.00"
			error={isInvalidNumber(borrowAmount) ? INVALID_NUMBER_MESSAGE : ''}
		/>

		<!-- Quick Amount Suggestions -->
		<div class="suggestions">
			<span class="suggestions-label">Suggested amounts:</span>
			<div class="suggestion-buttons">
				<button type="button" class="suggestion" onclick={() => (borrowAmount = '2000')}
					>2,000</button
				>
				<button type="button" class="suggestion" onclick={() => (borrowAmount = '5000')}
					>5,000</button
				>
				<button type="button" class="suggestion" onclick={() => (borrowAmount = '10000')}
					>10,000</button
				>
			</div>
		</div>

		<!-- Interest Rate -->
		<InterestRateField
			bind:value={rate.text}
			bind:mode={rate.mode}
			{branchId}
			debt={borrowDebtWei}
			error={rate.error}
			onDelegateChange={(delegate) => (rate.delegate = delegate.address)}
		/>

		<RedemptionInfo />

		<!-- Loan Summary -->
		<div class="summary">
			<h3 class="summary-title">Loan Summary</h3>
			<div class="summary-grid">
				<div class="summary-item">
					<span class="summary-label">Loan to Value (LTV)</span>
					<span class="summary-value">
						{#if ltv !== null}
							<Amount value={ltv} decimals={1} suffix="%" />
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="summary-item">
					<span class="summary-label">Liquidation Price</span>
					<span class="summary-value">
						<Amount value={liquidationPrice} prefix="$" decimals={2} />
						<StalePriceNote symbol={collateral as CollateralSymbol} />
					</span>
				</div>
				<div class="summary-item">
					<span class="summary-label">Interest Rate</span>
					<span class="summary-value">
						<Amount value={rate.fraction} units={16} decimals={2} suffix="%" />
					</span>
				</div>
				<div class="summary-item">
					<span class="summary-label">Upfront Fee</span>
					<span class="summary-value">
						{#if upfrontFee.current !== null}
							<Amount value={upfrontFee.current} decimals={2} suffix=" BOLD" />
						{:else}
							—
						{/if}
					</span>
				</div>
				<div class="summary-item">
					<span class="summary-label">Risk Level</span>
					{#if riskLevel !== null}
						<RiskBadge level={riskLevel} kind="liquidation" />
					{:else}
						<span class="summary-value">—</span>
					{/if}
				</div>
			</div>
		</div>

		{#if deposit.lacksGasDeposit}
			<Alert variant="error" title="Not enough ETH">{GAS_DEPOSIT_MESSAGE}</Alert>
		{/if}

		{#if !hasPrice}
			<Alert variant="warning" title="Price Unavailable">
				The live collateral price could not be fetched. Borrowing is disabled until it is available,
				as the risk preview depends on it.
			</Alert>
		{/if}

		<!-- Branch shutdown notice -->
		{#if isShutdown}
			<Alert variant="error" title="Branch Shutdown">
				The {collateral} branch is in shutdown mode. New loans cannot be opened on this branch.
			</Alert>
		{/if}

		{#if ccrBlock}
			<Alert variant="error" title="Branch collateral ratio too low">{ccrBlock.message}</Alert>
		{/if}

		<!-- Liquidation-risk acknowledgment gate -->
		<RiskAcknowledgment {status} bind:acknowledged />

		{#if belowBatchFloor && !isPastLiquidation(status)}
			<Alert variant="error" title="Not enough collateral for a batch">
				{batchCollateralRatioMessage(branchId)}
			</Alert>
		{/if}

		<!-- Submit Button -->
		{#if !wallet.isConnected}
			<ConnectWalletButton />
		{:else}
			<Button
				type="submit"
				variant="primary"
				size="lg"
				disabled={!isValidForm || submit.isSubmitting}
			>
				{submit.isSubmitting ? 'Processing...' : 'Open Borrow Position'}
			</Button>
		{/if}
	</form>
</Screen>

<style>
	.borrow-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
	}

	.suggestions {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.suggestions-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.suggestion-buttons {
		display: flex;
		gap: var(--space-8);
	}

	.suggestion {
		padding: var(--space-4) var(--space-12);
		font-size: var(--text-sm);
		color: var(--color-primary);
		background-color: rgba(75, 110, 245, 0.1);
		border-radius: var(--radius-full);
		transition: all var(--transition-fast);
	}

	.suggestion:hover {
		background-color: rgba(75, 110, 245, 0.2);
	}

	.summary {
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

	.summary-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-16);
	}

	.summary-item {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.summary-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary-value {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}
</style>
