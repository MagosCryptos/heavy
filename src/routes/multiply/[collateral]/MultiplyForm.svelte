<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen, ConnectWalletButton } from '#lib/components/layout/index.js';
	import { RedemptionInfo } from '#lib/components/redemption/index.js';
	import {
		AmountInput,
		InterestRateField,
		CollateralSelector,
		RiskAcknowledgment,
		LiquidationPriceInput,
		SwapLossNotice,
		WayBackNotice
	} from '#lib/components/forms/index.js';
	import {
		Amount,
		RiskBadge,
		StalePriceNote,
		SwapAgainstOracle
	} from '#lib/components/display/index.js';
	import { Button, Slider, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, shutdown } from '#lib/state/index.js';
	import { getFlowContext, type OpenLeverageRequest } from '#lib/state/transactions/index.js';
	import { Web3FlowSubmit } from '#lib/web3state/index.js';
	import { valueOfPredictedUpfrontFee } from '#lib/state/loans/upfrontFee.svelte.js';
	import { toFloat } from '#lib/utils/decimal.js';
	import { BRANCHES } from '#lib/state/deployment/deployment.js';
	import { findBranch } from '#lib/state/deployment/deployment.js';
	import { CollateralDeposit, RateChoice } from '#lib/state/loans/openLoan.svelte.js';
	import { formatNumber } from '#lib/utils/format.js';
	import {
		leverageLimits,
		liquidationPriceAtLeverage,
		snapLeverage
	} from '#lib/state/loans/leverage.js';
	import { assessPosition, ccrRestrictionFor } from '#lib/state/loans/positionAssessment.js';
	import {
		meetsMinDebt,
		isBelowBatchFloor,
		batchCollateralRatioMessage,
		isPastLiquidation,
		riskAllowsSubmit
	} from '#lib/state/loans/positionChecks.js';
	import { GAS_DEPOSIT_MESSAGE } from '#lib/state/account/balanceChecks.js';
	import {
		openLeverageQuote,
		priceImpactInWords,
		swapLeftover
	} from '#lib/state/loans/leverageQuotes.js';
	import { SwapCheck, judgeWayBack } from '#lib/state/loans/swapCheck.svelte.js';
	import { parseEther, maxUint256 } from 'viem';

	const flowContext = getFlowContext();

	const collateralParam = $derived(page.params.collateral?.toUpperCase() ?? 'ETH');

	// Get branch info
	const branch = $derived(findBranch(collateralParam) ?? BRANCHES[0]!);
	const branchId = $derived(branch.id);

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

	// Form state
	const deposit = new CollateralDeposit({ branchId: () => branchId, symbol: () => branch.symbol });
	let leverageFactor = $state(2.0);
	const rate = new RateChoice(() => branchId);
	const submit = new Web3FlowSubmit();

	// Get real price from state object (number — bigint would crash the float math
	// below). Without a live price the position math is fiction, so opening
	// is disabled until one is available.
	const livePrice = $derived(prices.getPrice(branch.symbol) ?? null);
	const hasPrice = $derived(livePrice !== null);
	const collateralPrice = $derived(livePrice ?? 0);

	// The leverage the branch allows; its maximum follows its MCR (110% ETH, 120% LSTs)
	const limits = $derived(leverageLimits(branchId));

	// What the user typed, parsed exactly; null when a field isn't a number.
	// Validation and calldata use these; the floats below are for display.
	const depositBigInt = $derived(deposit.wei ?? 0n);

	// Derived values
	const depositValue = $derived(deposit.number * collateralPrice);

	// The DEX quote for the swap that buys the flash-loaned collateral, taken
	// as the user types. The trove borrows exactly the quoted BOLD, which is
	// not the oracle value of that collateral: the pool's price and depth set
	// it. Live, wstETH 5 at 4.2x quoted 1% over the oracle, enough to cross
	// into at-risk with the preview still saying healthy. Each quote carries
	// the inputs it was taken for, and only one that still matches the form
	// is submitted.
	const quote = openLeverageQuote(
		() => ({ deposit: depositBigInt, leverage: leverageFactor, branchId }),
		() =>
			depositBigInt > 0n &&
			!isShutdown &&
			leverageFactor >= limits.min &&
			leverageFactor <= limits.max
	);
	const currentQuote = $derived(quote.current);
	// The oracle figures stand in until the quote is in
	const isEstimate = $derived(currentQuote === null);

	// What that swap gives up against the oracle: the zapper buys at whatever
	// the pool quotes, so the form judges the quote, and one that pays enough
	// over the collateral's oracle value opens only once the user accepted it
	const swap = new SwapCheck(() =>
		currentQuote === null
			? null
			: {
					sells: false,
					collateral: currentQuote.flashLoanAmount,
					bold: currentQuote.boldAmount,
					price: prices.getRawPrice(branch.symbol)
				}
	);

	// The way out of the position this opens, beside the way in: what selling
	// the collateral the swap buys would give up now. The form quoted the
	// purchase alone, and opened on a branch whose pool pays next to nothing
	// for the collateral.
	const wayBack = $derived(judgeWayBack(currentQuote, prices.getRawPrice(branch.symbol)));

	// Leverage calculations
	const totalExposure = $derived(
		currentQuote ? toFloat(currentQuote.totalDeposit) : deposit.number * leverageFactor
	);
	// What the swap borrows, before the upfront fee
	const borrowedWei = $derived.by(() => {
		if (currentQuote) return currentQuote.boldAmount;
		try {
			return parseEther(((totalExposure - deposit.number) * collateralPrice || 0).toFixed(6));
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
	const upfrontFee = valueOfPredictedUpfrontFee(() => {
		const fraction = rate.fraction;
		const debt = borrowedWei;
		const bid = branchId;
		// Delegating joins a batch, which the plain predictor doesn't model.
		const batch = rate.batchManager;
		if (debt <= 0n || fraction === null || fraction === 0n) return null;
		return { operation: 'open', branchId: bid, debt, rate: fraction, batchManager: batch };
	});

	// The trove's debt: the borrowed BOLD plus the upfront fee, which is what
	// the protocol checks the minimum debt and the collateral ratio against
	const debtWei = $derived(borrowedWei + (upfrontFee.current ?? 0n));
	const debtAmount = $derived(toFloat(debtWei));

	// The previewed position, over its total exposure as collateral
	const position = $derived(
		assessPosition({ branchId, collateral: totalExposure, debt: debtAmount, price: livePrice })
	);
	// What the liquidation-price field shows: the previewed position's, or,
	// before a deposit is typed, the one the chosen leverage implies
	const fieldLiquidationPrice = $derived(
		!hasPrice
			? null
			: depositBigInt > 0n
				? position.liquidationPrice
				: liquidationPriceAtLeverage(leverageFactor, collateralPrice, branchId)
	);

	// LTV = debt / (totalDeposit * price)
	const ltv = $derived(
		totalExposure * collateralPrice > 0 ? debtAmount / (totalExposure * collateralPrice) : 0
	);

	// Protocol-correct loan status for the leveraged position (uses total
	// exposure as the collateral), driving the acknowledgment gate below and
	// mirroring the reference LeverageScreen's agreeToLiquidationRisk flow.
	const status = $derived(position.status);
	let acknowledged = $state(false);

	// Delegating opens the trove into a batch, which the protocol holds to
	// MCR + BCR (ICRBelowMCRPlusBCR). The slider stops short of it, but the
	// quote and the fee can carry the debt past it.
	const belowBatchFloor = $derived(
		isBelowBatchFloor(
			rate.mode === 'delegate',
			hasPrice ? totalExposure * collateralPrice : null,
			debtAmount,
			branchId
		)
	);

	// A new position must leave the branch's collateral ratio at CCR or above,
	// in Safety Mode too (BorrowerOperations :360). Its collateral is the
	// deposit plus the flash-loaned collateral; until the quote is in, the
	// oracle estimate stands in, as it does in the summary.
	const ccrBlock = $derived.by(() => {
		if (deposit.wei === null || deposit.wei <= 0n || borrowedWei <= 0n) return null;
		let collIncrease: bigint;
		try {
			collIncrease = currentQuote
				? currentQuote.totalDeposit
				: parseEther(totalExposure.toFixed(18));
		} catch {
			return null;
		}
		return ccrRestrictionFor('open', branchId, {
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
			deposit.wei !== null &&
			deposit.wei > 0n &&
			deposit.error === '' &&
			!deposit.lacksGasDeposit &&
			currentQuote !== null &&
			meetsMinDebt(debtWei) &&
			rate.isValid &&
			leverageFactor >= limits.min &&
			leverageFactor <= limits.max &&
			// Require an explicit acknowledgment for an at-risk position, and block
			// outright when it would be liquidatable or underwater
			riskAllowsSubmit(status, acknowledged) &&
			swap.allowsSubmit &&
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
		const account = wallet.address;
		if (!account || !isValidPosition || isShutdown || !q) return;

		await submit.run('leverage', async () => {
			// Exact, from the typed percent (manual mode was validated above).
			// Delegating, the flow sends a zero rate on-chain and takes the
			// batch's own for the insertion hints.
			const interestRateBn = rate.fraction ?? 0n;

			// Build request
			const request: OpenLeverageRequest = {
				recipeId: 'openLeverage',
				account,
				branchId: branchId,
				collateralAmount: q.deposit,
				flashLoanAmount: q.flashLoanAmount,
				boldAmount: q.boldAmount,
				interestRate: interestRateBn,
				maxUpfrontFee: maxUint256,
				batchManager: rate.batchManager ?? undefined
			};

			await flowContext.start(request, {
				// The figures this quote signs, once more before the wallet
				review: [
					{ label: 'Deposit', value: `${formatNumber(toFloat(q.deposit), 4)} ${branch.symbol}` },
					{
						label: 'Total collateral',
						value: `${formatNumber(toFloat(q.totalDeposit), 4)} ${branch.symbol}`
					},
					{ label: 'Debt', value: `${formatNumber(debtAmount)} BOLD` },
					{ label: 'Price impact', value: priceImpactInWords(q.priceImpact) },
					{ label: 'Swap vs oracle price', value: swap.inWords ?? '—' },
					swapLeftover(branchId, branch.symbol),
					{ label: 'Loan to value', value: `${formatNumber(ltv * 100, 1)}%` },
					{
						label: 'Liquidation price',
						value:
							position.liquidationPrice === null
								? '—'
								: `$${formatNumber(position.liquidationPrice)}`
					}
				],
				// The deposit stayed in the form after the position opened, one
				// click away from opening a second one
				onSuccess: () => {
					deposit.reset();
					acknowledged = false;
					swap.reset();
				}
			});
		});
	}

	function handleLeverageChange(value: number) {
		leverageFactor = snapLeverage(value, limits.max);
	}
</script>

<Screen
	theme="multiply"
	width="form"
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
			bind:value={deposit.amount}
			symbol={branch.symbol}
			label="Deposit Collateral"
			secondaryValue={depositValue > 0 ? `$${depositValue.toLocaleString()}` : ''}
			maxValue={deposit.max}
			placeholder="0.00"
			disabled={submit.isSubmitting}
			error={deposit.error}
		/>

		<!-- Leverage Slider -->
		<Slider
			value={leverageFactor}
			onchange={handleLeverageChange}
			disabled={submit.isSubmitting}
			min={limits.min}
			max={limits.max}
			step={0.1}
			label="Leverage"
			valueLabel="{leverageFactor.toFixed(1)}x"
			minLabel="{limits.min}x"
			maxLabel="{limits.max.toFixed(1)}x"
		/>
		<LiquidationPriceInput
			liquidationPrice={fieldLiquidationPrice}
			collPrice={livePrice}
			{branchId}
			minLeverage={limits.min}
			maxLeverage={limits.max}
			onleverage={(value) => (leverageFactor = value)}
			disabled={submit.isSubmitting}
		/>

		<!-- Interest Rate -->
		<InterestRateField
			bind:value={rate.text}
			bind:mode={rate.mode}
			delegate={rate.delegate}
			{branchId}
			debt={debtWei}
			disabled={submit.isSubmitting}
			error={rate.error}
			onDelegateChange={(delegate) => rate.pickDelegate(delegate)}
		/>

		<RedemptionInfo />

		{#if deposit.lacksGasDeposit}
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
							<Amount value={position.liquidationPrice} prefix="$" decimals={2} />
							<StalePriceNote symbol={branch.symbol} />
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Interest Rate</span>
						<span class="summary-value">
							<Amount value={rate.fraction} units={16} decimals={2} suffix="%" />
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
							<Amount
								value={currentQuote?.priceImpact == null ? null : currentQuote.priceImpact * 100}
								decimals={2}
								suffix="%"
							/>
						</span>
					</div>
					<div class="summary-item">
						<span
							class="summary-label"
							title="What the swap gives up against the collateral's value at the oracle price: the pool's price, its fees and what BOLD trades at all count"
						>
							Swap vs Oracle Price
						</span>
						<span class="summary-value">
							<SwapAgainstOracle loss={swap.judged?.loss} />
						</span>
					</div>
					<div class="summary-item">
						<span
							class="summary-label"
							title="What the exchange would pay now for the collateral this swap buys, against its value at the oracle price. A leveraged position is left by selling collateral this way, unless its debt is repaid with BOLD from elsewhere"
						>
							Selling It Back vs Oracle Price
						</span>
						<span class="summary-value">
							<SwapAgainstOracle loss={wayBack?.loss} />
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Risk Level</span>
						{#if position.riskLevel !== null}
							<RiskBadge level={position.riskLevel} kind="liquidation" />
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

		{#if quote.noLiquidity}
			<Alert variant="error" title="Not enough liquidity">
				Not enough liquidity for this size. The exchange can't fill the swap, so lower the deposit
				or the leverage.
			</Alert>
		{:else if quote.flashLoanLimit !== null}
			<Alert variant="error" title="Too much to flash-loan">
				The extra {branch.symbol} comes from a flash loan, and Balancer, which lends it, holds
				<Amount value={quote.flashLoanLimit} decimals={4} suffix={` ${branch.symbol}`} />. Lower the
				deposit or the leverage.
			</Alert>
		{:else if quote.unavailable}
			<Alert variant="warning" title="Quote unavailable">
				The swap couldn't be quoted, so the position can't be opened yet. The quote is retried every
				12 seconds.
			</Alert>
		{/if}

		{#if submit.error}
			<Alert variant="error" title="Transaction not started">{submit.error}</Alert>
		{/if}

		{#if ccrBlock}
			<Alert variant="error" title="Branch collateral ratio too low">{ccrBlock.message}</Alert>
		{/if}

		<!-- What the swap gives up against the oracle, once it is worth saying: not
		     for a position refused for its risk, which has nothing to accept -->
		{#if !isPastLiquidation(status)}
			<SwapLossNotice
				check={swap}
				symbol={branch.symbol}
				advice="A smaller position, or less leverage, moves the pool less."
			/>
		{/if}

		<!-- Whether the collateral bought could be sold back: a warning, nothing to accept -->
		{#if !isPastLiquidation(status)}
			<WayBackNotice {wayBack} symbol={branch.symbol} />
		{/if}

		<!-- Liquidation-risk acknowledgment gate -->
		<RiskAcknowledgment {status} bind:acknowledged />

		{#if belowBatchFloor && !isPastLiquidation(status)}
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
			<ConnectWalletButton />
		{:else}
			<Button
				type="submit"
				variant="primary"
				size="lg"
				disabled={!isValidPosition || submit.isSubmitting}
			>
				{#if submit.isSubmitting}
					Processing...
				{:else if quote.loading}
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
		background-color: var(--color-accent-soft);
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
