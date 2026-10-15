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
		RiskAcknowledgment,
		LiquidationPriceInput
	} from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, StalePriceNote } from '#lib/components/display/index.js';
	import { Button, Slider, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, shutdown, liquityStats, safetyMode } from '#lib/stores/index.js';
	import {
		txContext,
		describeFlowStartError,
		getOpenLeverageFlowDefinition,
		predictOpenUpfrontFeeFor,
		type OpenLeverageRequest
	} from '#lib/transactions/index.js';
	import {
		parseDecimal,
		parseRatePercent,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';
	import { BRANCHES, readCollateralBalance } from '#lib/web3/index.js';
	import { findBranch, isWethBranch } from '#lib/web3/env.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { formatNumber } from '#lib/utils/format.js';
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
		LEVERAGE_FACTOR_MIN,
		getMaxLeverageFactor,
		getLiquidationPriceFromLeverage,
		roundLeverageFactor
	} from '#lib/utils/leverage.js';
	import {
		calculateLeverageParams,
		InsufficientLiquidityError,
		type LeverageQuote
	} from '#lib/leverage/quotes.js';
	import { parseEther, formatEther, maxUint256 } from 'viem';
	import type { Address, BranchId } from '#lib/types/index.js';
	import { poll } from '#lib/utils/poll.js';

	const collateralParam = $derived(page.params.collateral?.toUpperCase() ?? 'ETH');

	// Get branch info
	const branch = $derived(findBranch(collateralParam) ?? BRANCHES[0]!);
	const branchId = $derived(branch.id);
	// Native ETH in and out, through the WETH zapper
	const wethBranch = $derived(isWethBranch(branchId));

	// An unknown collateral param would otherwise fall through to BRANCHES[0]
	// (ETH) while the form still shows the bogus symbol — redirect to the ETH form.
	$effect(() => {
		if (!findBranch(collateralParam)) {
			goto(resolve('multiply/eth/'), { replace: true });
		}
	});

	// Opening a leveraged trove reverts on-chain on a shutdown branch
	// (upstream misses this guard; BorrowerOperations enforces it regardless)
	const isShutdown = $derived(shutdown.isBranchShutdown(branchId));

	// The collateral picker shows each branch's average rate from the stats
	// API, which only the dashboard loads on its own
	onMount(() => liquityStats.ensureLoaded());

	// Form state
	let depositAmount = $state('');
	let leverageFactor = $state(2.0);
	let interestRate = $state('5.5');
	let interestMode = $state<'manual' | 'delegate'>('manual');
	let selectedDelegate = $state<Address | null>(null);
	let isSubmitting = $state(false);
	// startFlow builds the steps before the modal opens, so a failure there
	// has nowhere else to be reported
	let startError = $state<string | null>(null);

	// Get real price from store (number — bigint would crash the float math
	// below). Without a live price the position math is fiction, so opening
	// is disabled until one is available.
	const livePrice = $derived(prices.getPrice(branch.symbol) ?? null);
	const hasPrice = $derived(livePrice !== null);
	const collateralPrice = $derived(livePrice ?? 0);

	// Min collateral ratio per branch (110% ETH, 120% LSTs)
	const minCollRatio = $derived(getBranchMCR(branchId));
	const maxLeverage = $derived(getMaxLeverageFactor(minCollRatio));

	// What the user typed, parsed exactly; null when a field isn't a number.
	// Validation and calldata use these; the floats below are for display.
	const depositWei = $derived(parseDecimal(depositAmount));
	const depositBigInt = $derived(depositWei ?? 0n);
	const depositNumber = $derived(toFloat(depositBigInt));
	const rateFraction = $derived(parseRatePercent(interestRate));
	const ratePercent = $derived(rateFraction === null ? null : toFloat(rateFraction, 16));

	// Derived values
	const depositValue = $derived(depositNumber * collateralPrice);

	// Real collateral balance backs the Max button: native ETH on branch 0
	// (opened via the raw-ETH zapper), the branch CollToken otherwise. Null
	// (Max hidden) until a balance is known.
	const collateralBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			const bid = branchId;
			return account ? () => readCollateralBalance(bid, account) : null;
		},
		{ label: 'fetch collateral balance' }
	);
	// On the ETH branch the deposit is sent as native msg.value alongside the
	// 0.0375 ETH gas compensation plus tx gas, so Max must leave that headroom
	// or the open reverts. LSTs pay gas comp in ETH separately.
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
		if (exceedsBalance(depositWei, balance)) return insufficientBalanceMessage(branch.symbol);
		if (wethBranch && depositWei !== null && depositWei > 0n) {
			if (exceedsBalance(depositWei + ETH_GAS_COMPENSATION, balance)) return GAS_DEPOSIT_MESSAGE;
		}
		return '';
	});
	const lacksGasDeposit = $derived(
		!wethBranch && wallet.ethBalance !== undefined && wallet.ethBalance < ETH_GAS_COMPENSATION
	);

	// The DEX quote for the swap that buys the flash-loaned collateral, taken
	// as the user types. The trove borrows exactly the quoted BOLD, which is
	// not the oracle value of that collateral: the pool's price and depth set
	// it. Live, wstETH 5 at 4.2x quoted 1% over the oracle, enough to cross
	// into at-risk with the preview still saying healthy. Each quote carries
	// the inputs it was taken for, and only one that still matches the form
	// is submitted.
	type FormQuote = LeverageQuote & { deposit: bigint; leverage: number; branchId: BranchId };
	const quote = new AsyncValue<FormQuote>(
		() => {
			const deposit = depositWei;
			const leverage = leverageFactor;
			const bid = branchId;
			if (deposit === null || deposit <= 0n || isShutdown) return null;
			if (leverage < LEVERAGE_FACTOR_MIN || leverage > maxLeverage) return null;
			return async () => ({
				...(await calculateLeverageParams(deposit, leverage, bid)),
				deposit,
				leverage,
				branchId: bid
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
			q.deposit === depositBigInt &&
			q.leverage === leverageFactor &&
			q.branchId === branchId
			? q
			: null;
	});
	const noLiquidity = $derived(quote.error instanceof InsufficientLiquidityError);
	const quoteUnavailable = $derived(quote.failed && quote.current === null && !noLiquidity);
	// The oracle figures stand in until the quote is in
	const isEstimate = $derived(currentQuote === null);

	// Leverage calculations
	const totalExposure = $derived(
		currentQuote ? toFloat(currentQuote.totalDeposit) : depositNumber * leverageFactor
	);
	// What the swap borrows, before the upfront fee
	const borrowedWei = $derived.by(() => {
		if (currentQuote) return currentQuote.boldAmount;
		try {
			return parseEther(((totalExposure - depositNumber) * collateralPrice || 0).toFixed(6));
		} catch {
			return 0n;
		}
	});

	// Predicted one-time upfront fee (~7 days of interest, charged on open),
	// read from HintHelpers — the leveraged debt is the borrowed BOLD, so the
	// fee is materially larger here than on a plain borrow. Display-only; the
	// on-chain maxUpfrontFee stays maxUint256, matching the reference. Debounced
	// so slider drags don't spam the RPC, and null whenever a prediction isn't
	// available so it never blocks submission.
	const upfrontFee = new AsyncValue(
		() => {
			const rate = rateFraction;
			const debt = borrowedWei;
			const bid = branchId;
			// Delegating joins a batch, which the plain predictor doesn't model.
			const batch = interestMode === 'delegate' ? selectedDelegate : null;
			if (debt <= 0n || rate === null || rate === 0n) return null;
			return () => predictOpenUpfrontFeeFor(bid, debt, rate, batch);
		},
		{ label: 'predict upfront fee', debounce: 300, keepWhileLoading: true }
	);

	// The trove's debt: the borrowed BOLD plus the upfront fee, which is what
	// the protocol checks the minimum debt and the collateral ratio against
	const debtWei = $derived(borrowedWei + (upfrontFee.current ?? 0n));
	const debtAmount = $derived(toFloat(debtWei));

	// null without a deposit and a debt: shown as —, not as a price of $0.00
	const liquidationPrice = $derived(getLiquidationPrice(totalExposure, debtAmount, minCollRatio));
	// What the liquidation-price field shows: the previewed position's, or,
	// before a deposit is typed, the one the chosen leverage implies
	const fieldLiquidationPrice = $derived(
		!hasPrice
			? null
			: depositBigInt > 0n
				? liquidationPrice
				: getLiquidationPriceFromLeverage(leverageFactor, collateralPrice, minCollRatio)
	);

	// LTV = debt / (totalDeposit * price)
	const ltv = $derived(
		totalExposure * collateralPrice > 0 ? debtAmount / (totalExposure * collateralPrice) : 0
	);

	// null without a price, rather than a "low" read off a price of 0
	const riskLevel = $derived.by(() => {
		const risk = getPositionRisk(totalExposure, debtAmount, livePrice, branchId);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});

	// Protocol-correct loan status for the leveraged position (uses total
	// exposure as the collateral), driving the acknowledgment gate below and
	// mirroring the reference LeverageScreen's agreeToLiquidationRisk flow.
	const loanDetails = $derived(
		getLoanDetails(
			totalExposure || null,
			debtAmount || null,
			ratePercent || null,
			minCollRatio,
			livePrice
		)
	);
	const status = $derived(loanDetails.status);
	let acknowledged = $state(false);

	// Delegating opens the trove into a batch, which the protocol holds to
	// MCR + BCR (ICRBelowMCRPlusBCR). The slider stops short of it, but the
	// quote and the fee can carry the debt past it.
	const belowBatchFloor = $derived(
		interestMode === 'delegate' &&
			hasPrice &&
			debtAmount > 0 &&
			!meetsMinCollateralRatio(totalExposure * collateralPrice, debtAmount, branchId, true)
	);

	// A new position must leave the branch's collateral ratio at CCR or above,
	// in Safety Mode too (BorrowerOperations :360). Its collateral is the
	// deposit plus the flash-loaned collateral; until the quote is in, the
	// oracle estimate stands in, as it does in the summary.
	const ccrBlock = $derived.by(() => {
		if (depositWei === null || depositWei <= 0n || borrowedWei <= 0n) return null;
		let collIncrease: bigint;
		try {
			collIncrease = currentQuote
				? currentQuote.totalDeposit
				: parseEther(totalExposure.toFixed(18));
		} catch {
			return null;
		}
		return ccrRestriction('open', safetyMode.getBranchTotals(branchId), {
			collIncrease,
			debtIncrease: borrowedWei,
			upfrontFee: upfrontFee.current ?? 0n
		});
	});

	// Validation
	const isValidPosition = $derived(
		wallet.isConnected &&
			!isShutdown &&
			hasPrice &&
			depositWei !== null &&
			depositWei > 0n &&
			depositError === '' &&
			!lacksGasDeposit &&
			currentQuote !== null &&
			meetsMinDebt(debtAmount) &&
			(interestMode === 'delegate'
				? selectedDelegate !== null
				: ratePercent !== null && isValidInterestRate(ratePercent)) &&
			leverageFactor >= LEVERAGE_FACTOR_MIN &&
			leverageFactor <= maxLeverage &&
			// Require an explicit acknowledgment for an at-risk position, and block
			// outright when it would be liquidatable or underwater
			(!requiresRiskAcknowledgment(status) || acknowledged) &&
			status !== 'liquidatable' &&
			status !== 'underwater' &&
			!belowBatchFloor &&
			ccrBlock === null
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();
		// The quote the summary shows, which was taken for the deposit and
		// leverage on screen. Its deposit and flash loan travel together: a
		// deposit paired with another deposit's flash loan opens at a leverage
		// nobody asked for.
		const q = currentQuote;
		if (!wallet.address || !isValidPosition || isShutdown || !q) return;

		isSubmitting = true;
		startError = null;

		try {
			// Exact, from the typed percent (manual mode was validated above).
			// Delegating, the flow sends a zero rate on-chain and takes the
			// batch's own for the insertion hints.
			const interestRateBn = rateFraction ?? 0n;

			// Build request
			const request: OpenLeverageRequest = {
				flowId: 'openLeverage',
				account: wallet.address,
				branchId: branchId,
				collateralAmount: q.deposit,
				flashLoanAmount: q.flashLoanAmount,
				boldAmount: q.boldAmount,
				interestRate: interestRateBn,
				maxUpfrontFee: maxUint256,
				batchManager: interestMode === 'delegate' && selectedDelegate ? selectedDelegate : undefined
			};

			const flowDef = getOpenLeverageFlowDefinition(request);
			await txContext.startFlow(request, flowDef, {
				// The figures this quote signs, once more before the wallet
				review: [
					{ label: 'Deposit', value: `${formatNumber(toFloat(q.deposit), 4)} ${branch.symbol}` },
					{
						label: 'Total collateral',
						value: `${formatNumber(toFloat(q.totalDeposit), 4)} ${branch.symbol}`
					},
					{ label: 'Debt', value: `${formatNumber(debtAmount)} BOLD` },
					{ label: 'Price impact', value: `${formatNumber(q.priceImpact * 100)}%` },
					{ label: 'Loan to value', value: `${formatNumber(ltv * 100, 1)}%` },
					{
						label: 'Liquidation price',
						value: liquidationPrice === null ? '—' : `$${formatNumber(liquidationPrice)}`
					}
				],
				// The deposit stayed in the form after the position opened, one
				// click away from opening a second one
				onSuccess: () => {
					depositAmount = '';
					acknowledged = false;
					collateralBalance.refresh();
				}
			});
		} catch (error) {
			console.error('Failed to start leverage flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}

	function handleLeverageChange(value: number) {
		leverageFactor = roundLeverageFactor(Math.min(value, maxLeverage));
	}
</script>

<Screen
	title="Leverage {branch.symbol}"
	subtitle="Get leveraged exposure to {branch.symbol} using BOLD"
>
	<form class="leverage-form" onsubmit={handleSubmit}>
		<!-- Collateral Selection -->
		<CollateralSelector
			value={branch.symbol}
			label="Select Collateral"
			onchange={(symbol) => goto(resolve(`multiply/${symbol.toLowerCase()}/`))}
		/>

		<!-- Deposit Amount -->
		<AmountInput
			bind:value={depositAmount}
			symbol={branch.symbol}
			label="Deposit Collateral"
			secondaryValue={depositValue > 0 ? `$${depositValue.toLocaleString()}` : ''}
			maxValue={maxCollateral}
			placeholder="0.00"
			disabled={isSubmitting}
			error={depositError}
		/>

		<!-- Leverage Slider -->
		<Slider
			value={leverageFactor}
			onchange={handleLeverageChange}
			disabled={isSubmitting}
			min={LEVERAGE_FACTOR_MIN}
			max={maxLeverage}
			step={0.1}
			label="Leverage"
			valueLabel="{leverageFactor.toFixed(1)}x"
			minLabel="{LEVERAGE_FACTOR_MIN}x"
			maxLabel="{maxLeverage.toFixed(1)}x"
		/>
		<LiquidationPriceInput
			liquidationPrice={fieldLiquidationPrice}
			collPrice={livePrice}
			{minCollRatio}
			minLeverage={LEVERAGE_FACTOR_MIN}
			{maxLeverage}
			onleverage={(value) => (leverageFactor = value)}
			disabled={isSubmitting}
		/>

		<!-- Interest Rate -->
		<InterestRateField
			bind:value={interestRate}
			bind:mode={interestMode}
			{branchId}
			debt={debtWei}
			disabled={isSubmitting}
			error={interestMode === 'manual' && isInvalidNumber(interestRate, 16)
				? INVALID_NUMBER_MESSAGE
				: ''}
			onDelegateChange={(delegate) => (selectedDelegate = delegate.address)}
		/>

		<RedemptionInfo />

		{#if lacksGasDeposit}
			<Alert variant="error" title="Not enough ETH">{GAS_DEPOSIT_MESSAGE}</Alert>
		{/if}

		{#if !hasPrice}
			<Alert variant="warning" title="Price Unavailable">
				The live collateral price could not be fetched. Opening a leveraged position is disabled
				until it is available, as all position math depends on it.
			</Alert>
		{/if}

		<!-- Position Summary -->
		{#if hasPrice}
			<div class="summary">
				<h3 class="summary-title">Leveraged Position Summary</h3>
				{#if isEstimate && depositBigInt > 0n}
					<p class="summary-note">
						Estimated at the oracle price until the swap is quoted. The position borrows what the
						exchange quotes.
					</p>
				{/if}
				<div class="summary-grid">
					<div class="summary-item highlight">
						<span class="summary-label">Total Exposure</span>
						<span class="summary-value">
							<Amount value={totalExposure} decimals={4} suffix={` ${branch.symbol}`} />
						</span>
						<span class="summary-secondary">
							~$<Amount value={totalExposure * collateralPrice} decimals={0} />
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label" title="The BOLD the swap borrows, plus the upfront fee">
							Debt{#if isEstimate}&nbsp;(estimate){/if}
						</span>
						<span class="summary-value">
							<Amount value={debtAmount} decimals={2} suffix=" BOLD" />
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Loan to Value (LTV)</span>
						<span class="summary-value">
							<Amount value={ltv * 100} decimals={1} suffix="%" />
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Liquidation Price</span>
						<span class="summary-value">
							<Amount value={liquidationPrice} prefix="$" decimals={2} />
							<StalePriceNote symbol={branch.symbol} />
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Interest Rate</span>
						<span class="summary-value">
							<Amount value={rateFraction} units={16} decimals={2} suffix="%" />
						</span>
					</div>
					<div class="summary-item">
						<span
							class="summary-label"
							title="One-time fee charged on opening, ~7 days of interest"
						>
							Upfront Fee
						</span>
						<span class="summary-value">
							{#if upfrontFee.current !== null}
								<Amount value={upfrontFee.current} decimals={2} suffix=" BOLD" />
							{:else}
								—
							{/if}
						</span>
					</div>
					<div class="summary-item">
						<span
							class="summary-label"
							title="How much worse the swap's rate is than for a small trade"
						>
							Price Impact
						</span>
						<span class="summary-value">
							{#if currentQuote}
								<Amount value={currentQuote.priceImpact * 100} decimals={2} suffix="%" />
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
		{/if}

		<!-- Branch shutdown notice -->
		{#if isShutdown}
			<Alert variant="error" title="Branch Shutdown">
				The {branch.symbol} branch is in shutdown mode. New loans cannot be opened on this branch.
			</Alert>
		{/if}

		{#if noLiquidity}
			<Alert variant="error" title="Not enough liquidity">
				Not enough liquidity for this size. The exchange can't fill the swap, so lower the deposit
				or the leverage.
			</Alert>
		{:else if quoteUnavailable}
			<Alert variant="warning" title="Quote unavailable">
				The swap couldn't be quoted, so the position can't be opened yet. The quote is retried every
				30 seconds.
			</Alert>
		{/if}

		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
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

		<!-- Info -->
		<Alert variant="info" title="How Leverage Works">
			<ul>
				<li>Your deposit is used as collateral to borrow BOLD</li>
				<li>BOLD is swapped for more {branch.symbol} to increase exposure</li>
				<li>Higher leverage = higher potential gains but also higher liquidation risk</li>
			</ul>
		</Alert>

		<!-- Submit Button -->
		{#if !wallet.isConnected}
			<Button type="button" variant="primary" size="lg" onclick={() => wallet.connect()}>
				Connect Wallet
			</Button>
		{:else}
			<Button type="submit" variant="primary" size="lg" disabled={!isValidPosition || isSubmitting}>
				{#if isSubmitting}
					Processing...
				{:else if quote.loading && !currentQuote}
					Quoting...
				{:else}
					Open Leveraged Position
				{/if}
			</Button>
		{/if}
	</form>
</Screen>

<style>
	.leverage-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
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

	.summary-note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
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

	.summary-item.highlight {
		grid-column: span 2;
		padding: var(--space-16);
		background-color: rgba(75, 110, 245, 0.1);
		border-radius: var(--radius-md);
	}

	.summary-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.summary-value {
		font-size: var(--text-lg);
		font-weight: var(--weight-semibold);
	}

	.summary-secondary {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}
</style>
