<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Screen } from '#lib/components/layout/index.js';
	import {
		AmountInput,
		InterestRateField,
		CollateralSelector,
		RiskAcknowledgment
	} from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, SummaryCard } from '#lib/components/display/index.js';
	import { Button, Slider, Alert } from '#lib/components/ui/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { wallet, prices, shutdown } from '#lib/stores/index.js';
	import {
		txContext,
		getOpenLeverageFlowDefinition,
		predictOpenUpfrontFeeFor,
		type OpenLeverageRequest
	} from '#lib/transactions/index.js';
	import { BRANCHES, wagmiConfig, getBranchContract } from '#lib/web3/index.js';
	import { getBalance, readContract } from '@wagmi/core';
	import { BRANCH_MCR, getLoanDetails } from '#lib/utils/risk.js';
	import { meetsMinDebt, isValidInterestRate } from '#lib/validation/position.js';
	import { ETH_GAS_COMPENSATION } from '#lib/transactions/constants.js';
	import {
		LEVERAGE_FACTOR_MIN,
		getMaxLeverageFactor,
		getLiquidationRisk,
		roundLeverageFactor,
		type RiskLevel
	} from '#lib/utils/leverage.js';
	import { calculateLeverageParams } from '#lib/leverage/quotes.js';
	import { parseEther, formatEther, maxUint256 } from 'viem';
	import type { Address } from '#lib/types/index.js';

	const collateralParam = $derived(page.params.collateral?.toUpperCase() ?? 'ETH');

	// Get branch info
	const branch = $derived(BRANCHES.find((b) => b.symbol === collateralParam) ?? BRANCHES[0]);
	const branchId = $derived(branch.id);

	// An unknown collateral param would otherwise fall through to BRANCHES[0]
	// (ETH) while the form still shows the bogus symbol — redirect to the ETH form.
	$effect(() => {
		if (!BRANCHES.some((b) => b.symbol === collateralParam)) {
			goto(resolve('multiply/eth'), { replace: true });
		}
	});

	// Opening a leveraged trove reverts on-chain on a shutdown branch
	// (upstream misses this guard; BorrowerOperations enforces it regardless)
	const isShutdown = $derived(shutdown.isBranchShutdown(branchId));

	// Form state
	let depositAmount = $state('');
	let leverageFactor = $state(2.0);
	let interestRate = $state('5.5');
	let interestMode = $state<'manual' | 'delegate'>('manual');
	let selectedDelegate = $state<Address | null>(null);
	let isSubmitting = $state(false);
	let isQuoting = $state(false);
	let quoteError = $state<string | null>(null);

	// Get real price from store (number — bigint would crash the float math
	// below). Without a live price the position math is fiction, so opening
	// is disabled until one is available.
	const livePrice = $derived(prices.getPrice(branch.symbol) ?? null);
	const hasPrice = $derived(livePrice !== null);
	const collateralPrice = $derived(livePrice ?? 0);

	// Min collateral ratio per branch (110% ETH, 120% LSTs)
	const minCollRatio = $derived(BRANCH_MCR[branchId] ?? 1.1);
	const maxLeverage = $derived(getMaxLeverageFactor(minCollRatio));

	// Derived values
	const depositValue = $derived(parseFloat(depositAmount) * collateralPrice || 0);
	// parseEther throws on malformed input (extra decimals, thousands separators);
	// guard it so a mid-typing value can't throw inside the reactive graph and
	// blank the page. Invalid input reads as 0n and is caught by validation.
	const depositBigInt = $derived.by(() => {
		if (!depositAmount) return 0n;
		try {
			return parseEther(depositAmount);
		} catch {
			return 0n;
		}
	});

	// Real collateral balance backs the Max button: native ETH on branch 0
	// (opened via the raw-ETH zapper), the branch CollToken otherwise. Null
	// (Max hidden) until a balance is known.
	let collateralBalance = $state<bigint | null>(null);
	$effect(() => {
		const account = wallet.address;
		const bid = branchId;
		if (!account) {
			collateralBalance = null;
			return;
		}
		// Clear immediately so a branch/account switch doesn't briefly offer the
		// previous branch's balance to the Max button until the new fetch lands.
		collateralBalance = null;
		let cancelled = false;
		const request =
			bid === 0
				? getBalance(wagmiConfig, { address: account }).then((b) => b.value)
				: (readContract(wagmiConfig, {
						...getBranchContract(bid, 'CollToken'),
						functionName: 'balanceOf',
						args: [account]
					}) as Promise<bigint>);
		request
			.then((balance) => {
				if (!cancelled) collateralBalance = balance;
			})
			.catch((error) => {
				console.error('Failed to fetch collateral balance:', error);
				if (!cancelled) collateralBalance = null;
			});
		return () => {
			cancelled = true;
		};
	});
	// On the ETH branch the deposit is sent as native msg.value alongside the
	// 0.0375 ETH gas compensation plus tx gas, so Max must leave that headroom
	// or the open reverts. LSTs pay gas comp in ETH separately.
	const ETH_MAX_RESERVE = ETH_GAS_COMPENSATION + parseEther('0.01');
	const maxCollateral = $derived.by(() => {
		if (collateralBalance === null) return '';
		if (branchId === 0) {
			const usable = collateralBalance > ETH_MAX_RESERVE ? collateralBalance - ETH_MAX_RESERVE : 0n;
			return formatEther(usable);
		}
		return formatEther(collateralBalance);
	});

	// Leverage calculations
	const totalExposure = $derived(parseFloat(depositAmount) * leverageFactor || 0);
	const flashLoanAmount = $derived(totalExposure - parseFloat(depositAmount) || 0);
	const borrowAmount = $derived(flashLoanAmount * collateralPrice || 0);
	// Estimated leveraged debt in wei for the interest-rate BOLD/year readout.
	const leverageDebtWei = $derived.by(() => {
		try {
			return parseEther((borrowAmount || 0).toFixed(6));
		} catch {
			return 0n;
		}
	});

	// Liquidation price = (debt * minCollRatio) / totalDeposit
	const liquidationPrice = $derived(
		borrowAmount > 0 && totalExposure > 0 ? (borrowAmount * minCollRatio) / totalExposure : 0
	);

	// LTV = debt / (totalDeposit * price)
	const ltv = $derived(
		totalExposure * collateralPrice > 0 ? borrowAmount / (totalExposure * collateralPrice) : 0
	);

	const maxLtv = $derived(1 / minCollRatio);
	const riskLevel = $derived<RiskLevel>(getLiquidationRisk(ltv, maxLtv));

	// Protocol-correct loan status for the leveraged position (uses total
	// exposure as the collateral), driving the acknowledgment gate below and
	// mirroring the reference LeverageScreen's agreeToLiquidationRisk flow.
	const loanDetails = $derived(
		getLoanDetails(
			totalExposure || null,
			borrowAmount || null,
			parseFloat(interestRate) || null,
			minCollRatio,
			livePrice
		)
	);
	const status = $derived(loanDetails.status);
	let acknowledged = $state(false);

	// Predicted one-time upfront fee (~7 days of interest, charged on open),
	// read from HintHelpers — the leveraged debt is the borrowed BOLD, so the
	// fee is materially larger here than on a plain borrow. Display-only; the
	// on-chain maxUpfrontFee stays maxUint256, matching the reference. Debounced
	// so slider drags don't spam the RPC, and null whenever a prediction isn't
	// available so it never blocks submission.
	let upfrontFee = $state<bigint | null>(null);

	$effect(() => {
		const rate = parseFloat(interestRate);
		const debt = leverageDebtWei;
		const bid = branchId;
		// Delegating joins a batch, which the plain predictor doesn't model.
		const batch = interestMode === 'delegate' ? selectedDelegate : null;
		if (debt <= 0n || !(rate > 0)) {
			upfrontFee = null;
			return;
		}
		let cancelled = false;
		const timer = setTimeout(() => {
			let rateBn: bigint;
			try {
				rateBn = parseEther((rate / 100).toString());
			} catch {
				if (!cancelled) upfrontFee = null;
				return;
			}
			predictOpenUpfrontFeeFor(bid, debt, rateBn, batch)
				.then((fee) => {
					if (!cancelled) upfrontFee = fee;
				})
				.catch((error) => {
					console.error('Failed to predict upfront fee:', error);
					if (!cancelled) upfrontFee = null;
				});
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});

	// Validation
	const isValidPosition = $derived(
		wallet.isConnected &&
			!isShutdown &&
			hasPrice &&
			parseFloat(depositAmount) > 0 &&
			meetsMinDebt(borrowAmount) &&
			(interestMode === 'delegate'
				? selectedDelegate !== null
				: isValidInterestRate(parseFloat(interestRate))) &&
			leverageFactor >= LEVERAGE_FACTOR_MIN &&
			leverageFactor <= maxLeverage &&
			// Require an explicit acknowledgment for an at-risk position, and block
			// outright when it would be liquidatable or underwater
			(status !== 'at-risk' || acknowledged) &&
			status !== 'liquidatable' &&
			status !== 'underwater'
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!wallet.address || !isValidPosition || isShutdown) return;

		isSubmitting = true;
		quoteError = null;

		try {
			// Quote against a snapshot, and submit the snapshot. The quote is a
			// round trip to the chain, and the inputs stay live across it — so
			// reading depositBigInt again below would pair the new deposit with
			// the old flash loan. Shrinking a 2 ETH deposit to 1 ETH under a 2x
			// quote opens at 3x; at 5x it lands on the MCR.
			const quotedDeposit = depositBigInt;
			const quotedLeverage = leverageFactor;

			isQuoting = true;
			const params = await calculateLeverageParams(quotedDeposit, quotedLeverage, branchId);
			isQuoting = false;

			if (depositBigInt !== quotedDeposit || leverageFactor !== quotedLeverage) {
				quoteError =
					'Your deposit or leverage changed while we were quoting. Check the summary and submit again.';
				return;
			}

			// Convert interest rate to bigint (5.5% -> 0.055 -> 55000000000000000)
			const interestRateBn = parseEther((parseFloat(interestRate) / 100).toString());

			// Build request
			const request: OpenLeverageRequest = {
				flowId: 'openLeverage',
				account: wallet.address,
				branchId: branchId,
				ownerIndex: 0, // First trove for this user
				collateralAmount: quotedDeposit,
				flashLoanAmount: params.flashLoanAmount,
				boldAmount: params.boldAmount,
				interestRate: interestRateBn,
				maxUpfrontFee: maxUint256,
				batchManager: interestMode === 'delegate' && selectedDelegate ? selectedDelegate : undefined
			};

			const flowDef = getOpenLeverageFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
		} catch (error) {
			console.error('Failed to start leverage flow:', error);
			quoteError = error instanceof Error ? error.message : 'Failed to calculate leverage';
		} finally {
			isSubmitting = false;
			isQuoting = false;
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
			onchange={(symbol) => goto(resolve(`multiply/${symbol.toLowerCase()}`))}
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
		/>

		<!-- Leverage Slider -->
		<Slider
			value={leverageFactor}
			onchange={handleLeverageChange}
			disabled={isSubmitting}
			min={LEVERAGE_FACTOR_MIN}
			max={Math.min(maxLeverage, 5)}
			step={0.1}
			label="Leverage"
			valueLabel="{leverageFactor.toFixed(1)}x"
			minLabel="{LEVERAGE_FACTOR_MIN}x"
			maxLabel="{Math.min(maxLeverage, 5).toFixed(1)}x"
		/>

		<!-- Interest Rate -->
		<InterestRateField
			bind:value={interestRate}
			bind:mode={interestMode}
			{branchId}
			debt={leverageDebtWei}
			disabled={isSubmitting}
			onDelegateChange={(delegate) => (selectedDelegate = delegate.address)}
		/>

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
						<span class="summary-label">Debt</span>
						<span class="summary-value">
							<Amount value={borrowAmount} decimals={2} suffix=" BOLD" />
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
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Interest Rate</span>
						<span class="summary-value">
							<Amount value={parseFloat(interestRate) || 0} decimals={2} suffix="%" />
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
							{#if upfrontFee !== null}
								<Amount value={Number(upfrontFee) / 1e18} decimals={2} suffix=" BOLD" />
							{:else}
								—
							{/if}
						</span>
					</div>
					<div class="summary-item">
						<span class="summary-label">Risk Level</span>
						<RiskBadge level={riskLevel === 'liquidatable' ? 'critical' : riskLevel} showLabel />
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

		<!-- Quote Error -->
		{#if quoteError}
			<Alert variant="error" title="Quote Error">
				{quoteError}
			</Alert>
		{/if}

		<!-- Liquidation-risk acknowledgment gate -->
		<RiskAcknowledgment {status} bind:acknowledged />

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
				{#if isQuoting}
					Calculating...
				{:else if isSubmitting}
					Processing...
				{:else}
					Open Leveraged Position
				{/if}
			</Button>
		{/if}
	</form>

	<!-- Transaction Modal -->
	<TxModal />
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
