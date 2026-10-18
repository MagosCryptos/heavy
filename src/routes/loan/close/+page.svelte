<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Button, Checkbox, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, troves, safetyMode, shutdown } from '#lib/stores/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import {
		txContext,
		describeFlowStartError,
		getCloseTroveFlowDefinition,
		getCloseLeverageFlowDefinition,
		type CloseTroveRequest,
		type CloseLeverageRequest
	} from '#lib/transactions/index.js';
	import { getLatestTroveData } from '#lib/troves/troveData.js';
	import { quoteExactOutput } from '#lib/leverage/quotes.js';
	import { applySlippage } from '#lib/utils/leverage.js';
	import { toFloat } from '#lib/utils/decimal.js';
	import type { BranchId, CollateralSymbol } from '#lib/types/index.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { readBoldBalance } from '#lib/web3/index.js';
	import { isWethBranch } from '#lib/web3/env.js';
	import { ETH_GAS_COMPENSATION } from '#lib/utils/protocol.js';
	import { formatEther } from 'viem';
	import { formatNumber } from '#lib/utils/format.js';
	import { ccrRestriction } from '#lib/utils/ccr.js';
	import { poll } from '#lib/utils/poll.js';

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
	// displayed repay amount comes from the same on-chain read. The last read
	// stays up while a newer one loads.
	const latestTrove = new AsyncValue(
		() => {
			const trove = loanContext.trove;
			if (!trove) return null;
			return () => getLatestTroveData(trove.collateralIndex as BranchId, BigInt(trove.troveId));
		},
		{ label: 'fetch latest trove debt', keepWhileLoading: true }
	);
	const latestDebt = $derived(latestTrove.current);

	// Use real loan data; fall back to the subgraph snapshot until the
	// on-chain read lands
	const loan = $derived({
		collateralSymbol: loanData.collateralSymbol,
		collateralAmount: loanData.collateralAmount,
		debtAmount: loanData.debtAmount,
		interestRate: loanData.interestRate
	});

	// What the entire debt is made of. The contract adds exactly these four
	// (TroveManager._getLatestTroveData), so the rows sum to the total. The
	// page used to show the entire debt as "Principal" and add the interest
	// on top, counting the interest twice.
	const debtBreakdown = $derived.by(() => {
		if (latestDebt === null) return null;
		const rows = [
			{ label: 'Recorded Debt', value: latestDebt.recordedDebt },
			{ label: 'Accrued Interest', value: latestDebt.accruedInterest }
		];
		if (latestDebt.accruedBatchManagementFee > 0n) {
			rows.push({ label: 'Batch Management Fee', value: latestDebt.accruedBatchManagementFee });
		}
		if (latestDebt.redistBoldDebtGain > 0n) {
			rows.push({ label: 'Redistributed Debt', value: latestDebt.redistBoldDebtGain });
		}
		return rows;
	});

	// Exact once the on-chain read lands, so the breakdown rows add up to it
	const totalDebt = $derived(latestDebt !== null ? latestDebt.entireDebt : loan.debtAmount);
	// Price only decorates the USD estimate — closing itself never needs it
	const collateralPrice = $derived(
		prices.getPrice(loan.collateralSymbol as CollateralSymbol) ?? null
	);
	// A leveraged trove holds no BOLD to repay with, so the plain closeTrove
	// path (which pulls BOLD from the wallet) is unusable for it. Offer a
	// "repay from collateral" close that flash-loans collateral, swaps it to
	// BOLD to clear the debt, and returns the rest — defaulting on for a loan
	// shown as a multiply position, as the reference frontend does, when the
	// zapper can act on it.
	const isMultiply = $derived(loanContext.mode === 'multiply' && loanContext.leverable === true);
	let repayOverride = $state<boolean | null>(null);
	const repayFromCollateral = $derived(repayOverride ?? isMultiply);

	// Live quote for the collateral-repay path: the collateral to flash-loan
	// (ExchangeHelpersV2 quote for debt + slippage) and the collateral left for
	// the user (entireColl − flashLoan). 'unviable' means the debt is worth
	// more collateral than the trove holds, so it cannot be closed this way.
	const quote = new AsyncValue(
		() => {
			if (!(repayFromCollateral && hasTrove && latestDebt)) return null;
			const debt = latestDebt.entireDebt;
			const coll = latestDebt.entireColl;
			const branchId = loanData.branchId;
			return async () => {
				const outputAmount = applySlippage(debt, CLOSE_SLIPPAGE_TOLERANCE, true);
				const flashLoanAmount = await quoteExactOutput(outputAmount, true, branchId);
				if (flashLoanAmount >= coll) return 'unviable' as const;
				return { flashLoanAmount, minCollateral: coll - flashLoanAmount };
			};
		},
		{ label: 'quote collateral-repay close', keepWhileLoading: true }
	);
	const closeQuote = $derived(quote.current === 'unviable' ? null : quote.current);
	const quoteState = $derived(
		quote.loading
			? 'loading'
			: quote.failed
				? 'error'
				: quote.current === 'unviable'
					? 'unviable'
					: 'idle'
	);

	// Collateral the user actually receives back: for a collateral-repay close
	// some is swapped to clear the debt, which only a quote says how much (null
	// while it loads, and when it failed or the position can't be closed this
	// way); otherwise the full deposit is returned.
	const collateralToReceive = $derived.by(() => {
		if (!repayFromCollateral) return loan.collateralAmount;
		return closeQuote === null ? null : Number(closeQuote.minCollateral) / 1e18;
	});
	const collateralToReceiveValue = $derived(
		collateralToReceive !== null && collateralPrice !== null
			? collateralToReceive * collateralPrice
			: null
	);

	// Repaying from the wallet burns the entire debt as of the block the close
	// lands in. Interest keeps adding to it until then, so the wallet needs a
	// little more than the debt on screen: 0.1%, days of interest at usual
	// rates. Short of it, an ETH-branch close would pay for its approval and
	// then revert.
	const boldBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account && hasTrove && !repayFromCollateral ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);
	const withBuffer = (debt: bigint) => debt + debt / 1000n;
	const boldNeeded = $derived(latestDebt !== null ? withBuffer(latestDebt.entireDebt) : null);
	const boldShort = $derived(
		!repayFromCollateral &&
			boldNeeded !== null &&
			boldBalance.current !== null &&
			boldBalance.current < boldNeeded
	);

	// The 0.0375 ETH gas deposit paid at opening comes back with the
	// collateral. Closing with BOLD on an LST branch goes through
	// BorrowerOperations, which returns it as WETH; the collateral-repay
	// zapper unwraps it to ETH. The ETH branch's route depends on the trove,
	// so it isn't named there.
	const gasDepositNote = $derived(
		isWethBranch(loanData.branchId)
			? `plus the ${formatEther(ETH_GAS_COMPENSATION)} ETH gas deposit`
			: `plus the ${formatEther(ETH_GAS_COMPENSATION)} ETH gas deposit, returned as ${repayFromCollateral ? 'ETH' : 'WETH'}`
	);

	// What the review before the wallet says is returned beside the collateral
	const gasDepositReview = $derived(
		isWethBranch(loanData.branchId)
			? `${formatEther(ETH_GAS_COMPENSATION)} ETH`
			: `${formatEther(ETH_GAS_COMPENSATION)} ETH, returned as ${repayFromCollateral ? 'ETH' : 'WETH'}`
	);
	const amountOf = (wei: bigint, places: number) => formatNumber(toFloat(wei), places);

	// closeTrove requires the branch to stay at CCR or above once the loan's
	// collateral and debt leave it, unless the branch is shut down (:722). In
	// Safety Mode that refuses closing any loan whose ratio is above the
	// branch's. Closing from collateral ends in the same closeTrove.
	const ccrBlock = $derived(
		latestDebt === null
			? null
			: ccrRestriction(
					'close',
					safetyMode.getBranchTotals(loanData.branchId),
					{ collDecrease: latestDebt.entireColl, debtDecrease: latestDebt.entireDebt },
					{ shutDown: shutdown.isBranchShutdown(loanData.branchId) }
				)
	);

	// Interest adds to the debt every block, so a page left open drifts from
	// what a close would repay. Submitting reads it again either way.
	const REFRESH_MS = 30_000;
	$effect(() =>
		poll(() => {
			latestTrove.refresh();
			boldBalance.refresh();
		}, REFRESH_MS)
	);

	let confirmed = $state(false);
	let isSubmitting = $state(false);
	let closeError = $state('');

	async function handleClose(e: Event) {
		e.preventDefault();
		if (!wallet.address || !confirmed || !hasTrove || boldShort || ccrBlock) return;

		// Re-read the loan on-chain once it is closed, Retry included. The
		// subgraph keeps listing it as active until it indexes the close, and
		// the loan page would go on offering to adjust it.
		const onSuccess = () => troves.fetchLiveData();

		isSubmitting = true;
		closeError = '';
		try {
			// Build the request from the chain as it is now, not as the page read
			// it. Interest, a redemption or a redistribution since then change the
			// debt and the collateral, and the buffers on the swap (0.05%) and on
			// the wallet (0.1%) don't cover days of interest.
			const latest = await getLatestTroveData(loanData.branchId, BigInt(loanData.troveId));
			latestTrove.refresh();

			if (repayFromCollateral) {
				// Re-quote at submit time so the flash-loan size reflects the
				// current pool price, not a stale on-mount reading
				const outputAmount = applySlippage(latest.entireDebt, CLOSE_SLIPPAGE_TOLERANCE, true);
				const flashLoanAmount = await quoteExactOutput(outputAmount, true, loanData.branchId);
				if (flashLoanAmount >= latest.entireColl) {
					closeError =
						'This position cannot be closed from its collateral — the debt is worth more than the collateral. Repay with BOLD instead.';
					return;
				}
				const request: CloseLeverageRequest = {
					flowId: 'closeLeverage',
					account: wallet.address,
					branchId: loanData.branchId,
					troveId: loanData.troveId,
					flashLoanAmount,
					minCollateralAmount: latest.entireColl - flashLoanAmount
				};
				const flowDef = getCloseLeverageFlowDefinition(request);
				const symbol = loan.collateralSymbol;
				await txContext.startFlow(request, flowDef, {
					onSuccess,
					// A close can't be undone: what leaves and what comes back, once more
					review: [
						{ label: 'Debt repaid', value: `${amountOf(latest.entireDebt, 2)} BOLD` },
						{
							label: 'Collateral sold to repay it',
							value: `${amountOf(flashLoanAmount, 4)} ${symbol}`
						},
						{
							label: 'Collateral returned (at least)',
							value: `${amountOf(latest.entireColl - flashLoanAmount, 4)} ${symbol}`
						},
						{ label: 'Gas deposit returned', value: gasDepositReview }
					]
				});
			} else {
				// The close burns the whole debt from the wallet. On the ETH branch
				// the approval is mined first, so a wallet that has fallen short
				// since the page read it would pay for the approval and then revert.
				const balance = await readBoldBalance(wallet.address);
				if (balance < withBuffer(latest.entireDebt)) {
					boldBalance.refresh();
					closeError =
						'Your wallet no longer holds enough BOLD to close this loan: it needs the debt as it is now, plus 0.1% for the interest until the transaction lands. The figures above are up to date. Top up, or repay from collateral.';
					return;
				}
				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: wallet.address,
					branchId: loanData.branchId,
					troveId: loanData.troveId
				};
				const flowDef = getCloseTroveFlowDefinition(request);
				const symbol = loan.collateralSymbol;
				await txContext.startFlow(request, flowDef, {
					onSuccess,
					review: [
						{
							label: 'Debt repaid',
							value: `${amountOf(latest.entireDebt, 2)} BOLD, from your wallet`
						},
						{ label: 'Collateral returned', value: `${amountOf(latest.entireColl, 4)} ${symbol}` },
						{ label: 'Gas deposit returned', value: gasDepositReview }
					]
				});
			}
		} catch (error) {
			console.error('Failed to start close flow:', error);
			closeError = describeFlowStartError(error);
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
				<span class="summary-secondary">{gasDepositNote}</span>
			</div>

			<div class="summary-item">
				<span class="summary-label">Total Debt to Repay</span>
				<TokenAmount value={totalDebt} symbol="BOLD" size="lg" />
			</div>
		</div>

		<div class="breakdown">
			<h4 class="breakdown-title">Debt Breakdown</h4>
			{#each debtBreakdown ?? [] as row (row.label)}
				<div class="breakdown-item">
					<span>{row.label}</span>
					<span><Amount value={row.value} decimals={2} suffix=" BOLD" /></span>
				</div>
			{/each}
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
					Part of your collateral is swapped to BOLD to clear the debt; the rest is returned to you.
					Required for leveraged positions, which hold no BOLD to repay with.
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

	{#if boldShort && boldNeeded !== null && boldBalance.current !== null}
		<Alert variant="error" title="Insufficient BOLD balance">
			Closing repays the whole debt, and interest adds to it until the transaction lands, so keep
			0.1% more than the debt: {formatNumber(toFloat(boldNeeded))} BOLD. Your wallet holds
			{formatNumber(toFloat(boldBalance.current))} BOLD. Or repay from collateral instead.
		</Alert>
	{/if}

	{#if ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">{ccrBlock.message}</Alert>
	{/if}

	<!-- Warning -->
	<Alert variant="warning" title="Important">
		This action will close your loan position entirely. You will need to open a new loan if you want
		to borrow again.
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
		<Button variant="primary" size="lg" onclick={() => wallet.connect()}>Connect Wallet</Button>
	{:else}
		<Button
			variant="negative"
			size="lg"
			disabled={!confirmed ||
				isSubmitting ||
				!hasTrove ||
				boldShort ||
				ccrBlock !== null ||
				(repayFromCollateral && (quoteState !== 'idle' || closeQuote === null))}
			onclick={handleClose}
		>
			{isSubmitting ? 'Processing...' : 'Close Loan & Withdraw Collateral'}
		</Button>
	{/if}

	<p class="alternative">
		Need to adjust your position instead?
		<a href={resolve('loan/colldebt/') + page.url.search}>Update your collateral or debt</a>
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

	/* Two columns of a seven-digit debt don't fit on a phone */
	@media (max-width: 640px) {
		.summary-grid {
			grid-template-columns: 1fr;
		}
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
