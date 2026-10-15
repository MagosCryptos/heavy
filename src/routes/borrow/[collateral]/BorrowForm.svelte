<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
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
		describeFlowStartError,
		getOpenBorrowFlowDefinition,
		predictOpenUpfrontFeeFor,
		type OpenBorrowRequest
	} from '#lib/transactions/index.js';
	import { readCollateralBalance } from '#lib/web3/index.js';
	import { findBranch, isWethBranch } from '#lib/web3/env.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { parseEther, formatEther, maxUint256 } from 'viem';
	import type { BranchId, Address, CollateralSymbol } from '#lib/types/index.js';
	import {
		getBranchMCR,
		getLoanDetails,
		getLiquidationPrice,
		getLtv,
		getPositionRisk,
		toRiskBadgeLevel,
		requiresRiskAcknowledgment,
		batchCollateralRatioMessage
	} from '#lib/utils/risk.js';
	import {
		meetsMinDebt,
		meetsMinCollateralRatio,
		isValidInterestRate
	} from '#lib/validation/position.js';
	import { ETH_GAS_COMPENSATION } from '#lib/transactions/constants.js';
	import { ccrRestriction } from '#lib/utils/ccr.js';
	import {
		exceedsBalance,
		insufficientBalanceMessage,
		GAS_DEPOSIT_MESSAGE
	} from '#lib/validation/balance.js';
	import {
		parseDecimal,
		parseRatePercent,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';

	const collateral = $derived(page.params.collateral?.toUpperCase() ?? 'ETH');

	const branchId = $derived(findBranch(collateral)?.id ?? 0);
	// Native ETH in and out, through the WETH zapper
	const wethBranch = $derived(isWethBranch(branchId));

	// An unknown collateral param would otherwise fall through to branch 0 (ETH)
	// while the form still shows the bogus symbol — redirect to the ETH form.
	$effect(() => {
		if (!findBranch(collateral)) {
			goto(resolve('borrow/eth/'), { replace: true });
		}
	});

	// Opening a trove reverts on-chain on a shutdown branch
	const isShutdown = $derived(shutdown.isBranchShutdown(branchId as BranchId));

	// The collateral picker shows each branch's average rate from the stats
	// API, which only the dashboard loads on its own
	onMount(() => liquityStats.ensureLoaded());

	// Form state
	let depositAmount = $state('');
	let borrowAmount = $state('');
	let interestRate = $state('5.5');
	let interestMode = $state<'manual' | 'delegate'>('manual');
	let selectedDelegate = $state<Address | null>(null);
	let isSubmitting = $state(false);
	// Building the flow reads on-chain preconditions (the LST allowance), and
	// startFlow rejects before the tx modal exists — so a failure here has
	// nowhere else to be shown.
	let startError = $state<string | null>(null);

	// Real price from the price feed — without it the risk preview would be
	// fiction, so opening is disabled until a live price is available
	const collateralPrice = $derived(
		prices.formattedPrices[collateral as keyof typeof prices.formattedPrices] ?? null
	);
	const hasPrice = $derived(collateralPrice !== null);

	// The user's real collateral balance backs the Max button. ETH is the
	// native balance (opened via the raw-ETH zapper); LSTs are the branch
	// CollToken. Null (Max hidden) until a balance is known.
	const collateralBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			const bid = branchId as BranchId;
			return account ? () => readCollateralBalance(bid, account) : null;
		},
		{ label: 'fetch collateral balance' }
	);
	// On the ETH branch the deposit is sent as native msg.value alongside the
	// 0.0375 ETH gas compensation plus tx gas, so Max must leave that headroom
	// or the open reverts with insufficient funds. LSTs pay gas comp in ETH
	// separately, so their full CollToken balance is spendable.
	const ETH_MAX_RESERVE = ETH_GAS_COMPENSATION + parseEther('0.01');
	const maxCollateral = $derived.by(() => {
		const balance = collateralBalance.current;
		if (balance === null) return '';
		if (wethBranch) {
			const usable = balance > ETH_MAX_RESERVE ? balance - ETH_MAX_RESERVE : 0n;
			return formatEther(usable);
		}
		return formatEther(balance);
	});

	// The open spends the collateral and a 0.0375 ETH gas deposit. On the ETH
	// branch both come out of the ETH balance; an LST open pulls the token
	// and sends the gas deposit as ETH. Short of either, an LST approval
	// would mine and the open would then revert.
	const depositError = $derived.by(() => {
		if (isInvalidNumber(depositAmount)) return INVALID_NUMBER_MESSAGE;
		const balance = collateralBalance.current;
		if (exceedsBalance(depositWei, balance)) return insufficientBalanceMessage(collateral);
		if (wethBranch && depositWei !== null && depositWei > 0n) {
			if (exceedsBalance(depositWei + ETH_GAS_COMPENSATION, balance)) return GAS_DEPOSIT_MESSAGE;
		}
		return '';
	});
	const lacksGasDeposit = $derived(
		!wethBranch && wallet.ethBalance !== undefined && wallet.ethBalance < ETH_GAS_COMPENSATION
	);

	// What the user typed, parsed exactly; null when a field isn't a number.
	// Validation and calldata use these; the floats below are for display.
	const depositWei = $derived(parseDecimal(depositAmount));
	const borrowWei = $derived(parseDecimal(borrowAmount));
	const rateFraction = $derived(parseRatePercent(interestRate));
	const depositNumber = $derived(depositWei === null ? 0 : toFloat(depositWei));
	const borrowValue = $derived(borrowWei === null ? 0 : toFloat(borrowWei));
	const ratePercent = $derived(rateFraction === null ? null : toFloat(rateFraction, 16));

	// Calculations
	const depositValue = $derived(collateralPrice !== null ? depositNumber * collateralPrice : null);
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
			const rate = rateFraction;
			const bid = branchId as BranchId;
			// Delegating joins a batch, which the plain predictor doesn't model —
			// pass the manager so the batch-aware predictor is used instead.
			const batch = interestMode === 'delegate' ? selectedDelegate : null;
			if (!meetsMinDebt(borrowValue) || rate === null || rate === 0n) return null;
			return () => predictOpenUpfrontFeeFor(bid, debt, rate, batch);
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
	const hasDeposit = $derived(depositWei !== null);
	const mcr = $derived(getBranchMCR(branchId));
	const ltv = $derived.by(() => {
		const fraction =
			collateralPrice !== null ? getLtv(depositNumber, debtValue, collateralPrice) : null;
		return fraction === null ? null : fraction * 100;
	});
	// null without a deposit and a debt: shown as —, not as a price of $0.00
	const liquidationPrice = $derived(getLiquidationPrice(depositNumber, debtValue, mcr));
	const riskLevel = $derived.by(() => {
		if (!hasDeposit) return null;
		const risk = getPositionRisk(depositNumber, debtValue, collateralPrice, branchId);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});

	// Protocol-correct loan status (healthy / at-risk / liquidatable /
	// underwater) from the shared risk model — drives the acknowledgment gate
	// below and mirrors the reference frontend's agreeToLiquidationRisk flow.
	const loanDetails = $derived(
		getLoanDetails(
			hasDeposit ? depositNumber : null,
			debtValue || null,
			ratePercent || null,
			mcr,
			collateralPrice
		)
	);
	const status = $derived(loanDetails.status);
	let acknowledged = $state(false);

	// Delegating opens the trove into a batch, which the protocol holds to
	// MCR + BCR rather than MCR (ICRBelowMCRPlusBCR). Liquidation is still at
	// MCR, so this is a floor of its own, not a risk level.
	const belowBatchFloor = $derived(
		interestMode === 'delegate' &&
			depositValue !== null &&
			debtValue > 0 &&
			!meetsMinCollateralRatio(depositValue, debtValue, branchId, true)
	);

	// A new loan must leave the branch's collateral ratio at CCR or above, in
	// Safety Mode too (BorrowerOperations :360). Without a fee prediction yet,
	// the loan is judged without it; the simulation is the backstop.
	const ccrBlock = $derived(
		depositWei !== null && depositWei > 0n && borrowWei !== null && borrowWei > 0n
			? ccrRestriction('open', safetyMode.getBranchTotals(branchId), {
					collIncrease: depositWei,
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
			depositWei !== null &&
			depositWei > 0n &&
			depositError === '' &&
			!lacksGasDeposit &&
			borrowWei !== null &&
			meetsMinDebt(borrowValue) &&
			// Manual mode validates the typed rate; delegate mode requires a selection.
			(interestMode === 'delegate'
				? selectedDelegate !== null
				: ratePercent !== null && isValidInterestRate(ratePercent)) &&
			// Require an explicit acknowledgment for an at-risk open, and block
			// outright when the position would be liquidatable or underwater
			(!requiresRiskAcknowledgment(status) || acknowledged) &&
			status !== 'liquidatable' &&
			status !== 'underwater' &&
			!belowBatchFloor &&
			ccrBlock === null
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();

		if (!wallet.address || !isValidForm || isShutdown) return;
		if (depositWei === null || borrowWei === null) return;
		// Manual mode was validated above. Delegating, the flow sends a zero
		// rate on-chain and takes the batch's own for the insertion hints.
		const interestRateBn = rateFraction ?? 0n;

		isSubmitting = true;
		startError = null;

		try {
			const request: OpenBorrowRequest = {
				flowId: 'openBorrow',
				account: wallet.address,
				branchId,
				collateralAmount: depositWei,
				borrowAmount: borrowWei,
				interestRate: interestRateBn,
				maxUpfrontFee: maxUint256,
				batchManager: interestMode === 'delegate' && selectedDelegate ? selectedDelegate : undefined
			};

			const flowDef = getOpenBorrowFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				// The amounts stayed in the form after the loan opened, one click
				// away from opening a second one
				onSuccess: () => {
					depositAmount = '';
					borrowAmount = '';
					acknowledged = false;
					collateralBalance.refresh();
				}
			});
		} catch (error) {
			console.error('Failed to start borrow flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen
	title="Borrow BOLD"
	documentTitle="Borrow BOLD with {collateral}"
	subtitle="Deposit collateral and borrow BOLD stablecoin"
>
	<form class="borrow-form" onsubmit={handleSubmit}>
		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
		{/if}

		<!-- Collateral Selection -->
		<CollateralSelector
			value={collateral}
			label="Select Collateral"
			onchange={(symbol) => goto(resolve(`borrow/${symbol.toLowerCase()}/`))}
		/>

		<!-- Deposit Amount -->
		<AmountInput
			bind:value={depositAmount}
			symbol={collateral}
			label="Deposit Collateral"
			secondaryValue={depositValue !== null && depositValue > 0
				? `$${depositValue.toLocaleString()}`
				: ''}
			maxValue={maxCollateral}
			placeholder="0.00"
			error={depositError}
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
			bind:value={interestRate}
			bind:mode={interestMode}
			{branchId}
			debt={borrowDebtWei}
			error={interestMode === 'manual' && isInvalidNumber(interestRate, 16)
				? INVALID_NUMBER_MESSAGE
				: ''}
			onDelegateChange={(delegate) => (selectedDelegate = delegate.address)}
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
						<Amount value={rateFraction} units={16} decimals={2} suffix="%" />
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

		{#if lacksGasDeposit}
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

		{#if belowBatchFloor && status !== 'liquidatable' && status !== 'underwater'}
			<Alert variant="error" title="Not enough collateral for a batch">
				{batchCollateralRatioMessage(branchId)}
			</Alert>
		{/if}

		<!-- Submit Button -->
		{#if !wallet.isConnected}
			<Button type="button" variant="primary" size="lg" onclick={() => wallet.connect()}>
				Connect Wallet
			</Button>
		{:else}
			<Button type="submit" variant="primary" size="lg" disabled={!isValidForm || isSubmitting}>
				{isSubmitting ? 'Processing...' : 'Open Borrow Position'}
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
