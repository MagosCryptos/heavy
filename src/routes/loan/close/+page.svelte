<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Button, Checkbox, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices } from '#lib/stores/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import {
		txContext,
		getCloseTroveFlowDefinition,
		getCloseLeverageFlowDefinition,
		getLatestTroveData,
		type CloseTroveRequest,
		type CloseLeverageRequest
	} from '#lib/transactions/index.js';
	import { quoteExactOutput } from '#lib/leverage/quotes.js';
	import { applySlippage } from '#lib/utils/leverage.js';
	import type { BranchId, CollateralSymbol } from '#lib/types/index.js';

	// Extra BOLD requested from the collateral swap above the exact debt so a
	// small price move between quote and execution still covers the debt.
	// Matches the reference frontend's LEVERAGE_SLIPPAGE_TOLERANCE (0.05%);
	// any surplus BOLD is refunded to the user by the zapper.
	const CLOSE_SLIPPAGE_TOLERANCE = 0.0005;

	// Get loan context from layout
	const loanContext = getLoanContext();
	const loanData = $derived(loanContext.loan);
	// The layout falls back to mock data when no trove is loaded — never
	// submit a transaction built from it
	const hasTrove = $derived(loanContext.trove !== null);

	// Live on-chain trove state: the close flow repays the ENTIRE debt
	// (principal + accrued interest + redistribution gains), so the
	// displayed repay amount comes from the same on-chain read
	let latestDebt = $state<{
		entireDebt: bigint;
		entireColl: bigint;
		accruedInterest: bigint;
	} | null>(null);

	$effect(() => {
		const trove = loanContext.trove;
		if (!trove) {
			latestDebt = null;
			return;
		}
		let cancelled = false;
		getLatestTroveData(trove.collateralIndex as BranchId, BigInt(trove.troveId))
			.then((data) => {
				if (!cancelled) {
					latestDebt = {
						entireDebt: data.entireDebt,
						entireColl: data.entireColl,
						accruedInterest: data.accruedInterest
					};
				}
			})
			.catch((error) => {
				console.error('Failed to fetch latest trove debt:', error);
				if (!cancelled) latestDebt = null;
			});
		return () => {
			cancelled = true;
		};
	});

	// Use real loan data; fall back to the subgraph snapshot until the
	// on-chain read lands
	const loan = $derived({
		collateralSymbol: loanData.collateralSymbol,
		collateralAmount: loanData.collateralAmount,
		debtAmount: loanData.debtAmount,
		interestRate: loanData.interestRate,
		accruedInterest: latestDebt !== null ? Number(latestDebt.accruedInterest) / 1e18 : 0
	});

	const totalDebt = $derived(
		latestDebt !== null ? Number(latestDebt.entireDebt) / 1e18 : loan.debtAmount
	);
	// Price only decorates the USD estimate — closing itself never needs it
	const collateralPrice = $derived(
		prices.getPrice(loan.collateralSymbol as CollateralSymbol) ?? null
	);
	// A leveraged trove holds no BOLD to repay with, so the plain closeTrove
	// path (which pulls BOLD from the wallet) is unusable for it. Offer a
	// "repay from collateral" close that flash-loans collateral, swaps it to
	// BOLD to clear the debt, and returns the rest — defaulting on for troves
	// the subgraph flags as leveraged, mirroring the reference frontend.
	const isLeveraged = $derived(loanContext.trove?.mightBeLeveraged ?? false);
	let repayOverride = $state<boolean | null>(null);
	const repayFromCollateral = $derived(repayOverride ?? isLeveraged);

	// Live quote for the collateral-repay path: the collateral to flash-loan
	// (ExchangeHelpersV2 quote for debt + slippage) and the collateral left for
	// the user (entireColl − flashLoan). 'unviable' means the debt is worth
	// more collateral than the trove holds, so it cannot be closed this way.
	let closeQuote = $state<{ flashLoanAmount: bigint; minCollateral: bigint } | null>(null);
	let quoteState = $state<'idle' | 'loading' | 'error' | 'unviable'>('idle');

	$effect(() => {
		if (!(repayFromCollateral && hasTrove && latestDebt)) {
			closeQuote = null;
			quoteState = 'idle';
			return;
		}
		const debt = latestDebt.entireDebt;
		const coll = latestDebt.entireColl;
		const branchId = loanData.branchId;
		let cancelled = false;
		quoteState = 'loading';
		(async () => {
			try {
				const outputAmount = applySlippage(debt, CLOSE_SLIPPAGE_TOLERANCE, true);
				const flashLoanAmount = await quoteExactOutput(outputAmount, true, branchId);
				if (cancelled) return;
				if (flashLoanAmount >= coll) {
					closeQuote = null;
					quoteState = 'unviable';
					return;
				}
				closeQuote = { flashLoanAmount, minCollateral: coll - flashLoanAmount };
				quoteState = 'idle';
			} catch (error) {
				console.error('Failed to quote collateral-repay close:', error);
				if (!cancelled) {
					closeQuote = null;
					quoteState = 'error';
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	});

	// Collateral the user actually receives back: for a collateral-repay close
	// some is swapped to clear the debt; otherwise the full deposit is returned.
	const collateralToReceive = $derived(
		repayFromCollateral && closeQuote !== null
			? Number(closeQuote.minCollateral) / 1e18
			: loan.collateralAmount
	);
	const collateralToReceiveValue = $derived(
		collateralPrice !== null ? collateralToReceive * collateralPrice : null
	);

	let confirmed = $state(false);
	let isSubmitting = $state(false);
	let closeError = $state('');

	async function handleClose(e: Event) {
		e.preventDefault();
		if (!wallet.address || !confirmed || !hasTrove) return;

		isSubmitting = true;
		closeError = '';
		try {
			if (repayFromCollateral) {
				// Re-quote at submit time so the flash-loan size reflects the
				// current pool price, not a stale on-mount reading
				if (!latestDebt) throw new Error('Loan details are still loading. Please try again.');
				const outputAmount = applySlippage(latestDebt.entireDebt, CLOSE_SLIPPAGE_TOLERANCE, true);
				const flashLoanAmount = await quoteExactOutput(outputAmount, true, loanData.branchId);
				if (flashLoanAmount >= latestDebt.entireColl) {
					throw new Error(
						'This position cannot be closed from its collateral — the debt is worth more than the collateral. Repay with BOLD instead.'
					);
				}
				const request: CloseLeverageRequest = {
					flowId: 'closeLeverage',
					account: wallet.address,
					branchId: loanData.branchId,
					troveId: loanData.troveId,
					flashLoanAmount,
					minCollateralAmount: latestDebt.entireColl - flashLoanAmount
				};
				const flowDef = getCloseLeverageFlowDefinition(request);
				await txContext.startFlow(request, flowDef);
			} else {
				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: wallet.address,
					branchId: loanData.branchId,
					troveId: loanData.troveId
				};
				const flowDef = getCloseTroveFlowDefinition(request);
				await txContext.startFlow(request, flowDef);
			}
		} catch (error) {
			console.error('Failed to start close flow:', error);
			closeError =
				error instanceof Error ? error.message : 'Failed to start the close. Please try again.';
		} finally {
			isSubmitting = false;
		}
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
				<TokenAmount value={collateralToReceive} symbol={loan.collateralSymbol} size="lg" />
				{#if collateralToReceiveValue !== null}
					<span class="summary-secondary">
						~$<Amount value={collateralToReceiveValue} decimals={0} />
					</span>
				{/if}
				{#if repayFromCollateral}
					<span class="summary-secondary">after swapping collateral to repay the debt</span>
				{/if}
			</div>

			<div class="summary-item">
				<span class="summary-label">Total Debt to Repay</span>
				<TokenAmount value={totalDebt} symbol="BOLD" size="lg" />
			</div>
		</div>

		<div class="breakdown">
			<h4 class="breakdown-title">Debt Breakdown</h4>
			<div class="breakdown-item">
				<span>Principal</span>
				<span><Amount value={loan.debtAmount} decimals={2} suffix=" BOLD" /></span>
			</div>
			<div class="breakdown-item">
				<span>Accrued Interest</span>
				<span><Amount value={loan.accruedInterest} decimals={2} suffix=" BOLD" /></span>
			</div>
			<div class="breakdown-item total">
				<span>Total</span>
				<span><Amount value={totalDebt} decimals={2} suffix=" BOLD" /></span>
			</div>
		</div>
	</div>

	<!-- Repay method -->
	{#if hasTrove}
		<div class="repay-method">
			<Checkbox
				checked={repayFromCollateral}
				label="Repay from collateral (no BOLD needed)"
				onchange={(v) => (repayOverride = v)}
			/>
			<p class="repay-hint">
				{#if repayFromCollateral}
					Part of your collateral is swapped to BOLD to clear the debt; the rest is returned to
					you. Required for leveraged positions, which hold no BOLD to repay with.
				{:else}
					The full debt is repaid from the BOLD in your wallet.
				{/if}
			</p>
		</div>

		{#if repayFromCollateral && quoteState === 'unviable'}
			<Alert variant="error" title="Cannot Close From Collateral">
				The debt is worth more than the collateral, so it cannot be repaid by swapping collateral.
				Repay with BOLD from your wallet instead (uncheck the option above).
			</Alert>
		{:else if repayFromCollateral && quoteState === 'error'}
			<Alert variant="warning" title="Quote Unavailable">
				The collateral-swap amount could not be quoted. Closing from collateral is disabled until
				the quote is available.
			</Alert>
		{/if}
	{/if}

	<!-- Warning -->
	<Alert variant="warning" title="Important">
		This action will close your loan position entirely.
		You will need to open a new loan if you want to borrow again.
	</Alert>

	<!-- Confirmation -->
	<Checkbox
		bind:checked={confirmed}
		label="I understand that this will close my loan and return my collateral"
	/>

	{#if closeError}
		<Alert variant="error" title="Error">{closeError}</Alert>
	{/if}

	{#if !wallet.isConnected}
		<Button variant="primary" size="lg" onclick={() => wallet.connect()}>
			Connect Wallet
		</Button>
	{:else}
		<Button
			variant="negative"
			size="lg"
			disabled={!confirmed ||
				isSubmitting ||
				!hasTrove ||
				(repayFromCollateral && (quoteState !== 'idle' || closeQuote === null))}
			onclick={handleClose}
		>
			{isSubmitting ? 'Processing...' : 'Close Loan & Withdraw Collateral'}
		</Button>
	{/if}

	<p class="alternative">
		Need to adjust your position instead?
		<a href={resolve('loan/colldebt') + page.url.search}>Update your collateral or debt</a>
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
