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
	import { Amount, RiskBadge } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import { wallet, prices, shutdown } from '#lib/stores/index.js';
	import {
		txContext,
		describeFlowStartError,
		getOpenBorrowFlowDefinition,
		predictOpenUpfrontFeeFor,
		type OpenBorrowRequest
	} from '#lib/transactions/index.js';
	import { wagmiConfig, getBranchContract } from '#lib/web3/index.js';
	import { getBalance, readContract } from '@wagmi/core';
	import { parseEther, formatEther, maxUint256 } from 'viem';
	import type { BranchId, Address } from '#lib/types/index.js';
	import { BRANCH_MCR, getLoanDetails } from '#lib/utils/risk.js';
	import { meetsMinDebt, isValidInterestRate } from '#lib/validation/position.js';
	import { ETH_GAS_COMPENSATION } from '#lib/transactions/constants.js';

	const collateral = $derived(page.params.collateral?.toUpperCase() ?? 'ETH');

	// Map collateral symbol to branch ID
	const BRANCH_IDS: Record<string, BranchId> = { ETH: 0, WSTETH: 1, RETH: 2 };
	const branchId = $derived(BRANCH_IDS[collateral] ?? 0);

	// An unknown collateral param would otherwise fall through to branch 0 (ETH)
	// while the form still shows the bogus symbol — redirect to the ETH form.
	$effect(() => {
		if (!(collateral in BRANCH_IDS)) {
			goto(resolve('borrow/eth'), { replace: true });
		}
	});

	// Opening a trove reverts on-chain on a shutdown branch
	const isShutdown = $derived(shutdown.isBranchShutdown(branchId as BranchId));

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
						...getBranchContract(bid as BranchId, 'CollToken'),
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
	// or the open reverts with insufficient funds. LSTs pay gas comp in ETH
	// separately, so their full CollToken balance is spendable.
	const ETH_MAX_RESERVE = ETH_GAS_COMPENSATION + parseEther('0.01');
	const maxCollateral = $derived.by(() => {
		if (collateralBalance === null) return '';
		if (branchId === 0) {
			const usable = collateralBalance > ETH_MAX_RESERVE ? collateralBalance - ETH_MAX_RESERVE : 0n;
			return formatEther(usable);
		}
		return formatEther(collateralBalance);
	});

	// Calculations
	const depositValue = $derived(
		collateralPrice !== null ? parseFloat(depositAmount) * collateralPrice || 0 : null
	);
	const borrowValue = $derived(parseFloat(borrowAmount) || 0);
	// Debt in wei for the interest-rate readouts; parseEther throws on partial input.
	const borrowDebtWei = $derived.by(() => {
		try {
			return parseEther(borrowAmount || '0');
		} catch {
			return 0n;
		}
	});
	const ltv = $derived(
		depositValue !== null ? (depositValue > 0 ? (borrowValue / depositValue) * 100 : 0) : null
	);
	const liquidationPrice = $derived(
		borrowValue > 0 && parseFloat(depositAmount) > 0
			? (borrowValue * (BRANCH_MCR[branchId] ?? 1.1)) / parseFloat(depositAmount)
			: 0
	);

	const riskLevel = $derived<'low' | 'medium' | 'high' | 'critical' | null>(
		ltv === null ? null : ltv < 50 ? 'low' : ltv < 70 ? 'medium' : ltv < 85 ? 'high' : 'critical'
	);

	// Predicted one-time upfront fee (~7 days of interest, charged on open),
	// read from HintHelpers. Display-only — the on-chain maxUpfrontFee stays
	// maxUint256, matching the reference frontend. Debounced so keystrokes
	// don't spam the RPC, and null whenever a prediction isn't available so it
	// never blocks submission.
	let upfrontFee = $state<bigint | null>(null);

	$effect(() => {
		const amount = parseFloat(borrowAmount);
		const rate = parseFloat(interestRate);
		const bid = branchId;
		// Delegating joins a batch, which the plain predictor doesn't model —
		// pass the manager so the batch-aware predictor is used instead.
		const batch = interestMode === 'delegate' ? selectedDelegate : null;
		if (!(amount >= 2000) || !(rate > 0)) {
			upfrontFee = null;
			return;
		}
		let cancelled = false;
		const timer = setTimeout(() => {
			let borrowBn: bigint;
			let rateBn: bigint;
			try {
				borrowBn = parseEther(borrowAmount);
				rateBn = parseEther((rate / 100).toString());
			} catch {
				if (!cancelled) upfrontFee = null;
				return;
			}
			predictOpenUpfrontFeeFor(bid as BranchId, borrowBn, rateBn, batch)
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

	// Protocol-correct loan status (healthy / at-risk / liquidatable /
	// underwater) from the shared risk model — drives the acknowledgment gate
	// below and mirrors the reference frontend's agreeToLiquidationRisk flow.
	const loanDetails = $derived(
		getLoanDetails(
			parseFloat(depositAmount) || null,
			borrowValue || null,
			parseFloat(interestRate) || null,
			BRANCH_MCR[branchId] ?? 1.1,
			collateralPrice
		)
	);
	const status = $derived(loanDetails.status);
	let acknowledged = $state(false);

	// Validation
	const isValidForm = $derived(
		wallet.isConnected &&
			!isShutdown &&
			hasPrice &&
			parseFloat(depositAmount) > 0 &&
			meetsMinDebt(parseFloat(borrowAmount)) &&
			// Manual mode validates the typed rate; delegate mode requires a selection.
			(interestMode === 'delegate'
				? selectedDelegate !== null
				: isValidInterestRate(parseFloat(interestRate))) &&
			// Require an explicit acknowledgment for an at-risk open, and block
			// outright when the position would be liquidatable or underwater
			(status !== 'at-risk' || acknowledged) &&
			status !== 'liquidatable' &&
			status !== 'underwater'
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();

		if (!wallet.address || !isValidForm || isShutdown) return;

		isSubmitting = true;
		startError = null;

		try {
			// Convert form values to BigInt (18 decimals)
			const collateralAmountBn = parseEther(depositAmount);
			const borrowAmountBn = parseEther(borrowAmount);
			const interestRateBn = parseEther((parseFloat(interestRate) / 100).toString()); // Convert % to decimal

			const request: OpenBorrowRequest = {
				flowId: 'openBorrow',
				account: wallet.address,
				branchId,
				collateralAmount: collateralAmountBn,
				borrowAmount: borrowAmountBn,
				interestRate: interestRateBn,
				maxUpfrontFee: maxUint256,
				batchManager: interestMode === 'delegate' && selectedDelegate ? selectedDelegate : undefined
			};

			const flowDef = getOpenBorrowFlowDefinition(request);
			await txContext.startFlow(request, flowDef);
		} catch (error) {
			console.error('Failed to start borrow flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<Screen title="Borrow BOLD" subtitle="Deposit collateral and borrow BOLD stablecoin">
	<form class="borrow-form" onsubmit={handleSubmit}>
		{#if startError}
			<Alert variant="error" title="Transaction not started">{startError}</Alert>
		{/if}

		<!-- Collateral Selection -->
		<CollateralSelector
			value={collateral}
			label="Select Collateral"
			onchange={(symbol) => goto(resolve(`borrow/${symbol.toLowerCase()}`))}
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
		/>

		<!-- Borrow Amount -->
		<AmountInput
			bind:value={borrowAmount}
			symbol="BOLD"
			label="Borrow BOLD"
			secondaryValue=""
			placeholder="0.00"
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
			onDelegateChange={(delegate) => (selectedDelegate = delegate.address)}
		/>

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
					</span>
				</div>
				<div class="summary-item">
					<span class="summary-label">Interest Rate</span>
					<span class="summary-value">
						<Amount value={parseFloat(interestRate) || 0} decimals={2} suffix="%" />
					</span>
				</div>
				<div class="summary-item">
					<span class="summary-label">Upfront Fee</span>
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
					{#if riskLevel !== null}
						<RiskBadge level={riskLevel} />
					{:else}
						<span class="summary-value">—</span>
					{/if}
				</div>
			</div>
		</div>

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

		<!-- Liquidation-risk acknowledgment gate -->
		<RiskAcknowledgment {status} bind:acknowledged />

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

	<!-- Transaction Modal -->
	<TxModal />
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
