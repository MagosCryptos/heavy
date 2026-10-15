<script lang="ts">
	import { AmountInput, RiskAcknowledgment } from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Tabs, Alert } from '#lib/components/ui/index.js';
	import { wallet, prices, troves, safetyMode } from '#lib/stores/index.js';
	import { getLoanContext } from '../+layout.svelte';
	import {
		getBranchMCR,
		getMinCollateralRatio,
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
		MIN_DEBT_BOLD
	} from '#lib/validation/position.js';
	import { exceedsBalance, insufficientBalanceMessage } from '#lib/validation/balance.js';
	import { readBoldBalance, readCollateralBalance } from '#lib/web3/index.js';
	import {
		txContext,
		describeFlowStartError,
		getAdjustTroveFlowDefinition,
		predictAdjustTroveUpfrontFee,
		type AdjustTroveRequest
	} from '#lib/transactions/index.js';
	import type { CollateralSymbol } from '#lib/types/index.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { ccrRestriction } from '#lib/utils/ccr.js';
	import { formatEther, maxUint256, parseEther } from 'viem';
	import {
		parseDecimal,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';

	// Get loan context from layout
	const loanContext = getLoanContext();
	const loan = $derived(loanContext.loan);
	// The layout falls back to mock data when no trove is loaded — never
	// submit a transaction built from it
	const hasTrove = $derived(loanContext.trove !== null);

	let mode = $state<'add' | 'remove'>('add');
	let collateralAmount = $state('');
	let debtAmount = $state('');
	let isSubmitting = $state(false);
	// Building the flow reads allowances on-chain, and startFlow rejects before
	// the tx modal exists — so a failure here has nowhere else to be shown.
	let startError = $state<string | null>(null);

	const modeTabs = [
		{ id: 'add', label: 'Add' },
		{ id: 'remove', label: 'Remove' }
	];

	// Get current loan values from context
	// Without a live price the preview math would be fiction — the values
	// show as unknown and submission is disabled until a price arrives
	const collateralPrice = $derived(
		prices.getPrice(loan.collateralSymbol as CollateralSymbol) ?? null
	);
	const hasPrice = $derived(collateralPrice !== null);

	const currentLoan = $derived({
		collateral: loan.collateralAmount,
		debt: loan.debtAmount
	});

	// What the user typed, parsed exactly; null when a field isn't a number.
	// The transaction uses these; the floats below drive the preview.
	const collateralWei = $derived(parseDecimal(collateralAmount));
	const debtWei = $derived(parseDecimal(debtAmount));
	const hasInvalidInput = $derived(
		isInvalidNumber(collateralAmount) || isInvalidNumber(debtAmount)
	);

	// Calculate new values
	const collateralChange = $derived(collateralWei === null ? 0 : toFloat(collateralWei));
	const debtChange = $derived(debtWei === null ? 0 : toFloat(debtWei));

	const newCollateral = $derived(
		mode === 'add'
			? currentLoan.collateral + collateralChange
			: currentLoan.collateral - collateralChange
	);

	// Predicted one-time upfront fee for a debt increase (~7 days of interest),
	// read from HintHelpers. Display-only — maxUpfrontFee stays maxUint256,
	// matching the reference. Only debt increases (mode 'add') incur it; null
	// whenever unavailable so it never blocks submission.
	const upfrontFee = new AsyncValue(
		() => {
			const debtBn = debtWei;
			if (!(hasTrove && mode === 'add' && debtBn !== null && debtBn > 0n)) return null;
			const bid = loan.branchId;
			const tid = loan.troveId;
			return () => predictAdjustTroveUpfrontFee(bid, BigInt(tid), debtBn);
		},
		{ label: 'predict upfront fee', debounce: 300, keepWhileLoading: true }
	);

	// A debt increase also adds the upfront fee, and the protocol checks the
	// collateral ratio against the debt with it
	const newDebt = $derived(
		mode === 'add'
			? currentLoan.debt +
					debtChange +
					(upfrontFee.current === null ? 0 : toFloat(upfrontFee.current))
			: currentLoan.debt - debtChange
	);

	const newCollateralValue = $derived(
		collateralPrice !== null ? newCollateral * collateralPrice : null
	);
	// LTV in percent; null without a price, or with no collateral left
	const ltvPercent = (collateral: number, debt: number) => {
		const fraction = collateralPrice !== null ? getLtv(collateral, debt, collateralPrice) : null;
		return fraction === null ? null : fraction * 100;
	};
	const newLtv = $derived(ltvPercent(newCollateral, newDebt));
	const mcr = $derived(getBranchMCR(loan.branchId));
	const newLiquidationPrice = $derived(getLiquidationPrice(newCollateral, newDebt, mcr));
	const currentLiquidationPrice = $derived(
		getLiquidationPrice(currentLoan.collateral, currentLoan.debt, mcr)
	);

	// The position before and after, exact from the trove's own amounts. The
	// placeholder shown before a trove loads has only the display floats.
	const currentCollateralValue = $derived(loanContext.trove?.deposit ?? currentLoan.collateral);
	const currentDebtValue = $derived(loanContext.trove?.debt ?? currentLoan.debt);
	const newCollateralValueExact = $derived.by(() => {
		const trove = loanContext.trove;
		if (!trove) return newCollateral;
		const change = collateralWei ?? 0n;
		return mode === 'add' ? trove.deposit + change : trove.deposit - change;
	});
	const newDebtValueExact = $derived.by(() => {
		const trove = loanContext.trove;
		if (!trove) return newDebt;
		const change = debtWei ?? 0n;
		return mode === 'add' ? trove.debt + change + (upfrontFee.current ?? 0n) : trove.debt - change;
	});

	// The same MCR-relative scale as the rest of the app. Withdrawing all the
	// collateral against debt is liquidatable, not "low".
	const riskLevel = $derived.by(() => {
		const risk = getPositionRisk(newCollateral, newDebt, collateralPrice, loan.branchId);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});
	const currentRiskLevel = $derived.by(() => {
		const risk = getPositionRisk(
			currentLoan.collateral,
			currentLoan.debt,
			collateralPrice,
			loan.branchId
		);
		return risk === null ? null : toRiskBadgeLevel(risk);
	});

	// Borrowing or withdrawing into the at-risk zone asks for the same
	// acknowledgment as opening there. A change that lowers the LTV isn't held
	// back for it; a position past liquidation is refused either way.
	const status = $derived(
		getLoanDetails(newCollateral, newDebt || null, loan.interestRate || null, mcr, collateralPrice)
			.status
	);
	const currentLtv = $derived(ltvPercent(currentLoan.collateral, currentLoan.debt));
	const raisesRisk = $derived(
		newLtv === null || currentLtv === null ? newDebt > 0 : newLtv > currentLtv
	);
	// Removing more than the loan holds has its own message; it isn't an
	// "underwater" position
	const overdrawn = $derived(newCollateral < 0 || newDebt < 0);
	const shownStatus = $derived(overdrawn || (status === 'at-risk' && !raisesRisk) ? null : status);
	let acknowledged = $state(false);

	// What the change takes from the wallet: the collateral added (ETH on the
	// ETH branch, which the zapper wraps), or the BOLD repaid
	const collateralBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			const bid = loan.branchId;
			return account && hasTrove && mode === 'add'
				? () => readCollateralBalance(bid, account)
				: null;
		},
		{ label: 'fetch collateral balance' }
	);
	const boldBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account && hasTrove && mode === 'remove' ? () => readBoldBalance(account) : null;
		},
		{ label: 'fetch BOLD balance' }
	);

	const collateralError = $derived.by(() => {
		if (isInvalidNumber(collateralAmount)) return INVALID_NUMBER_MESSAGE;
		if (mode === 'add' && exceedsBalance(collateralWei, collateralBalance.current)) {
			return insufficientBalanceMessage(loan.collateralSymbol);
		}
		return '';
	});
	const debtError = $derived.by(() => {
		if (isInvalidNumber(debtAmount)) return INVALID_NUMBER_MESSAGE;
		if (mode === 'remove' && exceedsBalance(debtWei, boldBalance.current)) {
			return insufficientBalanceMessage('BOLD');
		}
		return '';
	});

	// The most that can be repaid here: the loan keeps at least the minimum
	// debt (repaying it all is closing), and no more than the wallet holds.
	// A full-debt Max left 0 debt, which the form refused without saying why.
	const MIN_DEBT_WEI = parseEther(String(MIN_DEBT_BOLD));
	const maxRepay = $derived.by(() => {
		const trove = loanContext.trove;
		if (!trove || trove.debt <= MIN_DEBT_WEI) return '';
		const repayable = trove.debt - MIN_DEBT_WEI;
		const balance = boldBalance.current;
		return formatEther(balance !== null && balance < repayable ? balance : repayable);
	});

	// The most collateral that can leave: what keeps the loan at its minimum
	// collateral ratio (MCR, plus BCR in a batch), with 0.1% to spare for a price
	// that moves before the withdrawal lands, after the repayment typed beside
	// it. The whole deposit is withdrawable only when no debt is left, and the
	// loan keeps some. Max used to be the whole deposit, which the ratio check
	// then refused. Nothing is offered without a price to measure by.
	const WAD = 10n ** 18n;
	const maxRemoval = $derived.by(() => {
		const trove = loanContext.trove;
		const price = prices.getRawPrice(loan.collateralSymbol as CollateralSymbol);
		if (!trove || price === undefined || price === 0n) return '';
		const remainingDebt = trove.debt - (debtWei ?? 0n);
		if (remainingDebt <= 0n) return formatEther(trove.deposit);
		const ratioMilli = BigInt(Math.round(getMinCollateralRatio(loan.branchId, isInBatch) * 1000));
		const scale = 1_000n * 1_000n * price;
		const required = (remainingDebt * ratioMilli * 1_001n * WAD + scale - 1n) / scale;
		return trove.deposit > required ? formatEther(trove.deposit - required) : '';
	});

	// Validation
	const hasCollateralChange = $derived(collateralChange > 0);
	const hasDebtChange = $derived(debtChange > 0);
	const hasAnyChange = $derived(hasCollateralChange || hasDebtChange);

	const isValidRemoval = $derived(mode !== 'remove' || (newCollateral >= 0 && newDebt >= 0));

	// A trove in a batch is held to MCR + BCR after any adjustment
	const isInBatch = $derived(loanContext.trove?.isInBatch === true);

	// A redemption left the debt under the minimum. Every adjustment has to
	// bring it back over (adding collateral alone, or repaying, reverts), so
	// the only ways out are borrowing or closing.
	const isZombie = $derived(loanContext.trove?.isZombie === true);
	// Said next to the disabled button rather than left for the user to guess
	const minDebtMessage = $derived(
		hasAnyChange && newDebt >= 0 && !meetsMinDebt(newDebt)
			? isZombie
				? `Borrow enough to bring the debt back to at least ${MIN_DEBT_BOLD.toLocaleString('en-US')} BOLD, or close the loan.`
				: `A loan keeps at least ${MIN_DEBT_BOLD.toLocaleString('en-US')} BOLD of debt. To repay all of it, close the loan.`
			: null
	);

	// The resulting position must clear the branch MCR (MCR + BCR in a batch)
	// and the 2000 BOLD debt floor; adjustTrove reverts otherwise. A full
	// repay must go through Close, so a sub-floor remaining debt is invalid
	// here.
	const meetsCollateralRatio = $derived(
		newCollateralValue !== null &&
			meetsMinCollateralRatio(newCollateralValue, newDebt, loan.branchId, isInBatch)
	);
	const isValidResultingPosition = $derived(meetsMinDebt(newDebt) && meetsCollateralRatio);
	// Above MCR but under the batch's extra margin: the generic risk copy
	// doesn't explain the block
	const belowBatchFloor = $derived(
		isInBatch &&
			newCollateralValue !== null &&
			!meetsCollateralRatio &&
			meetsMinCollateralRatio(newCollateralValue, newDebt, loan.branchId)
	);

	// The branch's collateral-ratio rules (BorrowerOperations :1409). In Safety
	// Mode, borrowing more only if it brings the branch back to CCR, and a
	// withdrawal only with a repayment worth as much; otherwise, nothing that
	// pushes the branch under CCR.
	const ccrBlock = $derived(
		hasTrove && hasAnyChange && !hasInvalidInput
			? ccrRestriction(
					'adjust',
					safetyMode.getBranchTotals(loan.branchId),
					mode === 'add'
						? {
								collIncrease: collateralWei ?? 0n,
								debtIncrease: debtWei ?? 0n,
								upfrontFee: upfrontFee.current ?? 0n
							}
						: { collDecrease: collateralWei ?? 0n, debtDecrease: debtWei ?? 0n }
				)
			: null
	);

	const isValidForm = $derived(
		wallet.isConnected &&
			hasTrove &&
			// The checks above run on the loan's debt and collateral
			loanContext.liveFigures &&
			hasPrice &&
			hasAnyChange &&
			!hasInvalidInput &&
			collateralError === '' &&
			debtError === '' &&
			(!requiresRiskAcknowledgment(shownStatus) || acknowledged) &&
			shownStatus !== 'liquidatable' &&
			shownStatus !== 'underwater' &&
			isValidRemoval &&
			isValidResultingPosition &&
			ccrBlock === null
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!wallet.address || !isValidForm) return;

		isSubmitting = true;
		startError = null;
		try {
			// Exact changes as typed; positive = adding, negative = removing
			const collChangeAmount = collateralWei ?? 0n;
			const debtChangeAmount = debtWei ?? 0n;

			const collateralChangeBn = mode === 'add' ? collChangeAmount : -collChangeAmount;
			const debtChangeBn = mode === 'add' ? debtChangeAmount : -debtChangeAmount;

			const request: AdjustTroveRequest = {
				flowId: 'adjustTrove',
				account: wallet.address,
				branchId: loan.branchId,
				troveId: loan.troveId,
				collateralChange: collateralChangeBn,
				debtChange: debtChangeBn,
				maxUpfrontFee: maxUint256
			};

			const flowDef = getAdjustTroveFlowDefinition(request);
			// Only once the flow succeeds, Retry included: a failed flow keeps
			// the user's input
			await txContext.startFlow(request, flowDef, {
				onSuccess: () => {
					collateralAmount = '';
					debtAmount = '';
					acknowledged = false;
					collateralBalance.refresh();
					boldBalance.refresh();
					// Re-read the position on-chain. Leaving the pre-transaction
					// figures on screen invites a second adjustment computed from
					// balances that no longer exist; going through the subgraph
					// instead would show stale data until indexing catches up.
					return troves.fetchLiveData();
				}
			});
		} catch (error) {
			console.error('Failed to start adjust flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<form class="colldebt-form" onsubmit={handleSubmit}>
	{#if startError}
		<Alert variant="error" title="Transaction not started">{startError}</Alert>
	{/if}

	<div class="mode-selector">
		<Tabs
			tabs={modeTabs}
			active={mode}
			onchange={(id) => (mode = id as 'add' | 'remove')}
			panelId="colldebt-panel"
		/>
	</div>

	<div
		class="inputs"
		id="colldebt-panel"
		role="tabpanel"
		aria-labelledby="colldebt-panel-tab-{mode}"
	>
		<AmountInput
			bind:value={collateralAmount}
			symbol={loan.collateralSymbol}
			label={mode === 'add' ? 'Add Collateral' : 'Remove Collateral'}
			maxValue={mode === 'remove' ? maxRemoval : undefined}
			placeholder="0.00"
			error={collateralError}
		/>

		<AmountInput
			bind:value={debtAmount}
			symbol="BOLD"
			label={mode === 'add' ? 'Borrow More' : 'Repay Debt'}
			maxValue={mode === 'remove' ? maxRepay : undefined}
			placeholder="0.00"
			error={debtError}
		/>
	</div>

	<!-- Updated Loan Preview -->
	<UpdateBox title="Updated Loan Position">
		<ValueUpdate label="Collateral">
			{#snippet before()}
				<Amount value={currentCollateralValue} decimals={4} suffix={' ' + loan.collateralSymbol} />
			{/snippet}
			{#snippet after()}
				<Amount value={newCollateralValueExact} decimals={4} suffix={' ' + loan.collateralSymbol} />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Debt">
			{#snippet before()}
				<Amount value={currentDebtValue} decimals={2} suffix=" BOLD" />
			{/snippet}
			{#snippet after()}
				<Amount value={newDebtValueExact} decimals={2} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		{#if mode === 'add'}
			<ValueUpdate
				label="Upfront Fee"
				title="Charged once on borrowing more: about 7 days of interest"
			>
				{#snippet after()}
					<Amount value={upfrontFee.current} decimals={2} suffix=" BOLD" />
				{/snippet}
			</ValueUpdate>
		{/if}
		<ValueUpdate label="LTV">
			{#snippet before()}
				<Amount value={currentLtv} decimals={1} suffix="%" />
			{/snippet}
			{#snippet after()}
				<Amount value={newLtv} decimals={1} suffix="%" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Liquidation Price">
			{#snippet before()}
				<Amount value={currentLiquidationPrice} prefix="$" decimals={0} />
			{/snippet}
			{#snippet after()}
				<Amount value={newLiquidationPrice} prefix="$" decimals={0} />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Risk Level">
			{#snippet before()}
				{#if currentRiskLevel !== null}
					<RiskBadge level={currentRiskLevel} kind="liquidation" brief />
				{:else}
					—
				{/if}
			{/snippet}
			{#snippet after()}
				{#if riskLevel !== null}
					<RiskBadge level={riskLevel} kind="liquidation" brief />
				{:else}
					—
				{/if}
			{/snippet}
		</ValueUpdate>
	</UpdateBox>

	<!-- Liquidation-risk acknowledgment gate -->
	{#if hasAnyChange}
		<RiskAcknowledgment status={shownStatus} bind:acknowledged />
	{/if}

	{#if minDebtMessage}
		<Alert variant="error" title="Below the minimum debt">{minDebtMessage}</Alert>
	{/if}

	{#if ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">{ccrBlock.message}</Alert>
	{/if}

	{#if belowBatchFloor}
		<Alert variant="error" title="Not enough collateral for a batch">
			{batchCollateralRatioMessage(loan.branchId)}
		</Alert>
	{/if}

	{#if !hasPrice}
		<Alert variant="warning" title="Price Unavailable">
			The live collateral price could not be fetched. Position changes are disabled until it is
			available, as the risk preview depends on it.
		</Alert>
	{/if}

	{#if mode === 'remove' && newCollateral < 0}
		<Alert variant="error">Cannot remove more collateral than you have deposited.</Alert>
	{:else if mode === 'remove' && newDebt < 0}
		<Alert variant="error">Cannot repay more debt than you owe.</Alert>
	{:else if !wallet.isConnected}
		<Button type="button" variant="primary" size="lg" onclick={() => wallet.connect()}>
			Connect Wallet
		</Button>
	{:else}
		<Button type="submit" variant="primary" size="lg" disabled={!isValidForm || isSubmitting}>
			{isSubmitting ? 'Processing...' : mode === 'add' ? 'Add to Position' : 'Remove from Position'}
		</Button>
	{/if}
</form>

<style>
	.colldebt-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.mode-selector {
		margin-bottom: var(--space-8);
	}

	.inputs {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}
</style>
