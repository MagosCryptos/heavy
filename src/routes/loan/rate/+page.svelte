<script lang="ts">
	import { InterestRateField } from '#lib/components/forms/index.js';
	import { Amount, RiskBadge, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import {
		wallet,
		troves,
		prices,
		safetyMode,
		protocolStats,
		delegates
	} from '#lib/stores/index.js';
	import type { Address, CollateralSymbol, Delegate } from '#lib/types/index.js';
	import type { FormattedTrove } from '#lib/graphql/index.js';
	import {
		txContext,
		describeFlowStartError,
		getAdjustInterestRateFlowDefinition,
		getSetBatchManagerFlowDefinition,
		getSwitchBatchManagerFlowDefinition,
		getRemoveFromBatchFlowDefinition,
		predictAdjustInterestRateUpfrontFee,
		predictJoinBatchUpfrontFee,
		predictRemoveFromBatchUpfrontFee,
		secondsUntilRateAdjFree,
		type AdjustInterestRateRequest,
		type SetBatchManagerRequest,
		type SwitchBatchManagerRequest,
		type RemoveFromBatchRequest
	} from '#lib/transactions/index.js';
	import {
		parseRatePercent,
		formatRatePercent,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import { ccrRestriction } from '#lib/utils/ccr.js';
	import { formatNumber } from '#lib/utils/format.js';
	import { isValidInterestRate, meetsMinCollateralRatio } from '#lib/validation/position.js';
	import { batchCollateralRatioMessage, getRedemptionRisk } from '#lib/utils/risk.js';
	import type { BranchId } from '#lib/types/index.js';
	import { getLoanContext } from '../+layout.svelte';

	// Get loan context from layout
	const loanContext = getLoanContext();
	const loan = $derived(loanContext.loan);
	// The layout falls back to mock data when no trove is loaded — never
	// submit a transaction built from it
	const hasTrove = $derived(loanContext.trove !== null);

	// A redemption that takes debt under MIN_DEBT leaves the trove zombie, and
	// BorrowerOperations.adjustTroveInterestRate requires an *active* trove — so
	// a rate change reverts until the debt is topped back up. null means the
	// on-chain read hasn't landed yet; only a confirmed true blocks the form.
	const isZombie = $derived(loanContext.trove?.isZombie === true);

	let interestRate = $state('5.5');
	let rateMode = $state<'manual' | 'delegate'>('manual');
	let isSubmitting = $state(false);
	// Building the batch flows reads on-chain state, and startFlow rejects
	// before the tx modal exists — so a failure here has nowhere else to show.
	let startError = $state<string | null>(null);
	let userEdited = $state(false);
	let selectedDelegate = $state<Delegate | null>(null);

	// Use real values from loan context
	const currentRate = $derived(loan.interestRate);
	const currentDebt = $derived(loan.debtAmount);
	const isInBatch = $derived(
		Boolean(loan.batchManager) && loan.batchManager !== '0x0000000000000000000000000000000000000000'
	);

	// The rate the manual paths submit: whatever the text field holds, parsed
	// exactly (null when it isn't a number). manualRate is its percent, for
	// display and the bounds check.
	const manualRateFraction = $derived(parseRatePercent(interestRate));
	const manualRate = $derived(manualRateFraction === null ? 0 : toFloat(manualRateFraction, 16));

	// The rate the trove ends up at. In delegate mode that is the delegate's,
	// not the text field — which still holds the seeded current rate, or a
	// manual edit made before switching modes. Summarising from the field showed
	// a 9% delegate's join fee under a "New Rate" of 5.5%. null until a delegate
	// is picked, so the summary shows nothing rather than a rate nobody chose.
	const effectiveRate = $derived(
		rateMode === 'delegate'
			? selectedDelegate
				? Number(selectedDelegate.interestRate) / 1e16
				: null
			: manualRate
	);
	// The rates before and after as exact 1e18 fractions, for the preview
	const currentRateFraction = $derived(loanContext.trove?.interestRate ?? null);
	const newRateFraction = $derived(
		rateMode === 'delegate' ? (selectedDelegate?.interestRate ?? null) : manualRateFraction
	);
	const debtWei = $derived(loanContext.trove?.debt ?? null);
	const yearlyInterestAt = (rate: bigint | null) =>
		rate === null || debtWei === null ? null : (debtWei * rate) / 10n ** 18n;

	// Debt redeemed before this loan, and what that means for redemption risk,
	// at a rate. The brackets hold the loan's own debt at its current rate, so
	// at a higher bracket that debt would count as ahead of itself: it moves
	// with the loan, so it is taken out.
	function redemptionExposure(ratePercent: number | null) {
		if (ratePercent === null) return null;
		const inputs = protocolStats.getDebtInFront(loan.branchId, ratePercent);
		if (inputs === null || inputs.branchTotalDebt === 0n) return null;
		let debtInFront = inputs.debtInFront;
		const current = protocolStats.getDebtInFront(loan.branchId, currentRate);
		if (current && debtWei !== null && debtInFront > current.debtInFront) {
			debtInFront = debtInFront > debtWei ? debtInFront - debtWei : 0n;
		}
		const risk = getRedemptionRisk(toFloat(debtInFront), toFloat(inputs.branchTotalDebt)) as
			'low' | 'medium' | 'high';
		return { debtInFront, risk };
	}
	const currentExposure = $derived(redemptionExposure(currentRate));
	const newExposure = $derived(redemptionExposure(effectiveRate));

	// The management fee of the delegate the loan is with now, for the fee
	// row: joining, switching or leaving changes it
	const currentDelegate = new AsyncValue(
		() => {
			const manager = loan.batchManager;
			const bid = loan.branchId as BranchId;
			return isInBatch && manager ? () => delegates.fetchDelegate(bid, manager as Address) : null;
		},
		{ label: 'fetch the current delegate' }
	);
	const currentFee = $derived(isInBatch ? (currentDelegate.current?.fee ?? null) : 0);
	const newFee = $derived(rateMode === 'delegate' ? (selectedDelegate?.fee ?? null) : 0);
	const showsFee = $derived(isInBatch || rateMode === 'delegate');

	// Seed the field with the trove's current rate (once it loads) until the
	// user edits it, so the preview's rate change starts at 0 instead of a
	// misleading default like 5.5%.
	// Rounded to hundredths of a percent; keepingRate below treats anything
	// that close to the current rate as unchanged.
	$effect(() => {
		const rate = loanContext.trove?.interestRate;
		if (!userEdited && rate !== undefined && rate > 0n) {
			interestRate = formatRatePercent(rate, 2);
		}
	});

	// Leaving a batch at the batch's own rate is free at any time:
	// _removeFromBatch charges the upfront fee only when the new rate differs
	// from the batch's *and* the cooldown is running. So for a batched trove an
	// unchanged rate is a submission in its own right — it means "leave the
	// delegate" — and requiring a change pushed users into paying the fee.
	//
	// "Unchanged" means within half a hundredth of a percentage point of the
	// on-chain rate, the most the two-decimal seed above can differ from it.
	// A 0.01-point change is a change.
	const KEEP_RATE_TOLERANCE = 5n * 10n ** 13n;
	const keepingRate = $derived.by(() => {
		const current = loanContext.trove?.interestRate;
		if (manualRateFraction === null || current === undefined) return false;
		const difference = manualRateFraction - current;
		return (difference < 0n ? -difference : difference) <= KEEP_RATE_TOLERANCE;
	});

	// The rate removeFromBatch is sent. Keeping the batch's rate has to send it
	// exactly: currentRate is a lossy Number round-trip of the on-chain value, so
	// re-parsing the displayed percentage misses the contract's equality test by
	// a few wei and the fee comes back. getLatestTroveData reports a batched
	// trove's rate as the batch's, so the trove's own bigint is that value.
	function removeFromBatchRate(trove: FormattedTrove, keep: boolean, rate: bigint): bigint {
		return keep ? trove.interestRate : rate;
	}

	// Validation
	const isValidManualChange = $derived(
		wallet.isConnected &&
			manualRateFraction !== null &&
			isValidInterestRate(manualRate) &&
			(!keepingRate || isInBatch)
	);

	// Upfront fee
	//
	// Every rate change made within INTEREST_RATE_ADJ_COOLDOWN (7 days) of the
	// previous one is charged an upfront fee of roughly a week's interest on
	// the *entire* debt — on a large loan that is hundreds of BOLD, and the
	// protocol gives no warning. Predict it here so the user sees the number
	// before signing; the flows cap the transaction just above the same
	// prediction.
	const cooldownSecondsLeft = $derived(
		secondsUntilRateAdjFree(loanContext.trove?.lastInterestRateAdjTime ?? null)
	);
	const isWithinCooldown = $derived(cooldownSecondsLeft !== null && cooldownSecondsLeft > 0n);

	const cooldownRemaining = $derived.by(() => {
		if (cooldownSecondsLeft === null || cooldownSecondsLeft === 0n) return null;
		const total = Number(cooldownSecondsLeft);
		const days = Math.floor(total / 86400);
		const hours = Math.floor((total % 86400) / 3600);
		if (days > 0) return `${days}d ${hours}h`;
		const minutes = Math.floor((total % 3600) / 60);
		return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
	});

	// null whenever a prediction isn't available, so it never blocks submission
	const upfrontFee = new AsyncValue(
		() => {
			const trove = loanContext.trove;
			// Delegate mode without a pick, or no change worth submitting, has no
			// fee to quote yet.
			const quoting = rateMode === 'delegate' ? selectedDelegate !== null : isValidManualChange;
			if (!trove || isZombie || !quoting) return null;
			const bid = loan.branchId;
			const tid = loan.troveId;
			const delegate = selectedDelegate;
			// Each of the four submit paths has its own predictor — using the
			// plain one everywhere would misreport the batch cases, which also
			// carry the manager's accrued management fee. The conversions run
			// inside the load, where a throw is reported as a failed prediction.
			if (rateMode === 'delegate' && delegate) {
				return () => predictJoinBatchUpfrontFee(bid, BigInt(tid), delegate.address);
			}
			const rate = manualRateFraction;
			if (rate === null) return null;
			if (isInBatch) {
				const keep = keepingRate;
				return () =>
					predictRemoveFromBatchUpfrontFee(
						bid,
						BigInt(tid),
						removeFromBatchRate(trove, keep, rate)
					);
			}
			return () => predictAdjustInterestRateUpfrontFee(bid, BigInt(tid), rate);
		},
		{ label: 'predict upfront fee', debounce: 300, keepWhileLoading: true }
	);

	// Joining or switching a batch charges the upfront fee and then needs
	// MCR + BCR on the debt with it (BorrowerOperations._applyUpfrontFee), so a
	// loan that is fine on its own can be refused. Without a price it isn't
	// judged here; the transaction's simulation still catches it.
	const collateralPrice = $derived(
		prices.getPrice(loan.collateralSymbol as CollateralSymbol) ?? null
	);
	const belowBatchFloor = $derived(
		rateMode === 'delegate' &&
			selectedDelegate !== null &&
			collateralPrice !== null &&
			!meetsMinCollateralRatio(
				loan.collateralAmount * collateralPrice,
				currentDebt + (upfrontFee.current === null ? 0 : toFloat(upfrontFee.current)),
				loan.branchId,
				true
			)
	);

	// The changes that charge the upfront fee, and with it BorrowerOperations'
	// check that the branch ends at CCR or above (_applyUpfrontFee :1186):
	// joining or switching a delegate, always; a manual change inside the
	// cooldown, unless it leaves a batch at the batch's own rate. In Safety
	// Mode every one of them reverts; otherwise, one whose fee would push the
	// branch under CCR. An unknown cooldown doesn't block.
	const chargesFee = $derived(
		rateMode === 'delegate'
			? selectedDelegate !== null
			: isValidManualChange && isWithinCooldown && !(isInBatch && keepingRate)
	);
	const ccrBlock = $derived(
		hasTrove && !isZombie && chargesFee
			? ccrRestriction('fee', safetyMode.getBranchTotals(loan.branchId), {
					upfrontFee: upfrontFee.current ?? 0n
				})
			: null
	);
	// What is still possible without the fee
	const ccrHint = $derived(
		rateMode === 'delegate'
			? 'Joining or switching a delegate always charges one.'
			: isInBatch
				? `Leaving your delegate at its current rate is free, and so is any rate in ${cooldownRemaining}.`
				: `The rate can be changed without a fee in ${cooldownRemaining}.`
	);

	// What a change that charges the upfront fee shows before the wallet: the
	// fee is hundreds of BOLD on a large loan, and the protocol says nothing of
	// it on-chain. A free change asks for no extra confirmation.
	const feeReview = $derived.by(() => {
		if (!chargesFee || effectiveRate === null) return undefined;
		const fee = upfrontFee.current;
		return [
			...(rateMode === 'delegate' && selectedDelegate
				? [{ label: 'Delegate', value: selectedDelegate.name }]
				: []),
			{
				label: 'Interest rate',
				value: `${formatNumber(currentRate, 2)}% → ${formatNumber(effectiveRate, 2)}%`
			},
			{
				label: 'Upfront fee',
				value:
					fee === null
						? 'About a week of interest on your whole debt'
						: `${formatNumber(toFloat(fee), 2)} BOLD, added to your debt`
			}
		];
	});

	const isValidDelegateChange = $derived(
		wallet.isConnected && selectedDelegate !== null && !belowBatchFloor
	);
	const isValidChange = $derived(
		hasTrove &&
			// The fee preview and the checks run on the loan's debt
			loanContext.liveFigures &&
			!isZombie &&
			(rateMode === 'manual' ? isValidManualChange : isValidDelegateChange) &&
			ccrBlock === null
	);

	function handleDelegateSelect(delegate: Delegate) {
		selectedDelegate = delegate;
	}

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!wallet.address || !hasTrove) return;

		// Re-read the position on-chain after a confirmed change, Retry
		// included; the subgraph would still be serving the old rate and batch
		// manager until it indexes, and the stale batch manager picks the wrong
		// flow on the next submit.
		const onSuccess = () => troves.fetchLiveData();

		isSubmitting = true;
		startError = null;
		try {
			if (rateMode === 'delegate' && selectedDelegate && isInBatch) {
				// Already delegated: setInterestBatchManager reverts for troves
				// in a batch — switching delegates goes through switchBatchManager
				const request: SwitchBatchManagerRequest = {
					flowId: 'switchBatchManager',
					account: wallet.address,
					branchId: loan.branchId,
					troveId: loan.troveId,
					newBatchManager: selectedDelegate.address,
					currentInterestRate: loanContext.trove!.interestRate,
					newInterestRate: selectedDelegate.interestRate
				};

				const flowDef = getSwitchBatchManagerFlowDefinition(request);
				await txContext.startFlow(request, flowDef, { onSuccess, review: feeReview });
			} else if (rateMode === 'delegate' && selectedDelegate) {
				// Join batch delegation
				const request: SetBatchManagerRequest = {
					flowId: 'setBatchManager',
					account: wallet.address,
					branchId: loan.branchId,
					troveId: loan.troveId,
					batchManager: selectedDelegate.address,
					minInterestRate: selectedDelegate.constraints.minInterestRate,
					maxInterestRate: selectedDelegate.constraints.maxInterestRate,
					minInterestRateChangePeriod: selectedDelegate.constraints.minInterestRateChangePeriod
				};

				const flowDef = getSetBatchManagerFlowDefinition(request);
				await txContext.startFlow(request, flowDef, { onSuccess, review: feeReview });
			} else if (rateMode === 'manual' && isInBatch) {
				// Remove from batch, at a new rate or the batch's current one
				const newInterestRateBn = removeFromBatchRate(
					loanContext.trove!,
					keepingRate,
					manualRateFraction!
				);

				const request: RemoveFromBatchRequest = {
					flowId: 'removeFromBatch',
					account: wallet.address,
					branchId: loan.branchId,
					troveId: loan.troveId,
					newInterestRate: newInterestRateBn
				};

				const flowDef = getRemoveFromBatchFlowDefinition(request);
				await txContext.startFlow(request, flowDef, { onSuccess, review: feeReview });
			} else {
				// Simple rate adjustment, at exactly the typed rate
				const newInterestRateBn = manualRateFraction!;

				const request: AdjustInterestRateRequest = {
					flowId: 'adjustInterestRate',
					account: wallet.address,
					branchId: loan.branchId,
					troveId: loan.troveId,
					newInterestRate: newInterestRateBn
				};

				const flowDef = getAdjustInterestRateFlowDefinition(request);
				await txContext.startFlow(request, flowDef, { onSuccess, review: feeReview });
			}
		} catch (error) {
			console.error('Failed to start rate adjustment flow:', error);
			startError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<form class="rate-form" onsubmit={handleSubmit}>
	{#if startError}
		<Alert variant="error" title="Transaction not started">{startError}</Alert>
	{/if}

	<div class="current-rate">
		<span class="current-label">Current Interest Rate</span>
		<span class="current-value">
			<Amount value={currentRate} decimals={2} suffix="%" size="lg" />
		</span>
	</div>

	<!--
		The field owns the delegate picker: it opens the modal for this branch and
		hands back the whole Delegate, which the batch requests need (constraints
		for a join, the rate for a switch).
	-->
	<InterestRateField
		bind:value={interestRate}
		bind:mode={rateMode}
		label="New Interest Rate"
		branchId={loan.branchId}
		debt={loanContext.trove?.debt}
		delegateAddress={selectedDelegate?.address ?? ''}
		disabled={isSubmitting}
		error={rateMode === 'manual' && isInvalidNumber(interestRate, 16) ? INVALID_NUMBER_MESSAGE : ''}
		onchange={() => (userEdited = true)}
		onDelegateChange={handleDelegateSelect}
	/>

	<!-- Rate Preview -->
	<UpdateBox title="Rate Change Summary">
		<ValueUpdate label={rateMode === 'delegate' ? 'Interest Rate (delegate)' : 'Interest Rate'}>
			{#snippet before()}
				<Amount value={currentRateFraction ?? currentRate} units={16} decimals={2} suffix="%" />
			{/snippet}
			{#snippet after()}
				<Amount value={newRateFraction} units={16} decimals={2} suffix="%" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Yearly Interest">
			{#snippet before()}
				<Amount
					value={yearlyInterestAt(currentRateFraction)}
					decimals={2}
					prefix="~"
					suffix=" BOLD"
				/>
			{/snippet}
			{#snippet after()}
				<Amount value={yearlyInterestAt(newRateFraction)} decimals={2} prefix="~" suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate
			label="Debt in Front"
			title="Debt at lower rates, redeemed before this loan (estimated from rate brackets)"
		>
			{#snippet before()}
				<Amount value={currentExposure?.debtInFront ?? null} decimals={0} suffix=" BOLD" />
			{/snippet}
			{#snippet after()}
				<Amount value={newExposure?.debtInFront ?? null} decimals={0} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="Redemption Risk">
			{#snippet before()}
				{#if currentExposure}
					<RiskBadge level={currentExposure.risk} kind="redemption" brief />
				{:else}
					—
				{/if}
			{/snippet}
			{#snippet after()}
				{#if newExposure}
					<RiskBadge level={newExposure.risk} kind="redemption" brief />
				{:else}
					—
				{/if}
			{/snippet}
		</ValueUpdate>
		{#if showsFee}
			<ValueUpdate label="Management Fee">
				{#snippet before()}
					<Amount
						value={currentFee === null ? null : currentFee * 100}
						decimals={2}
						suffix="% / year"
					/>
				{/snippet}
				{#snippet after()}
					<Amount value={newFee === null ? null : newFee * 100} decimals={2} suffix="% / year" />
				{/snippet}
			</ValueUpdate>
		{/if}
		<ValueUpdate label="Outstanding Debt">
			{#snippet after()}
				<Amount value={debtWei ?? currentDebt} decimals={0} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate
			label="Upfront Fee"
			title="Charged on a rate change within 7 days of the previous one, and on every delegate join or switch"
		>
			{#snippet after()}
				<Amount value={upfrontFee.current} decimals={2} suffix=" BOLD" />
			{/snippet}
		</ValueUpdate>
	</UpdateBox>

	<!--
		The protocol charges an upfront fee (~7 days of interest on the entire
		debt) for any rate change made within 7 days of the previous one, and
		says nothing about it on-chain. Warn while the cooldown is running, and
		confirm when it isn't.

		Joining a batch is charged regardless of the cooldown
		(BorrowerOperations.setInterestBatchManager: "An upfront fee is always
		charged upon joining a batch"), and switchBatchManager ends in that same
		join — so in delegate mode the cooldown says nothing about the fee.

		Leaving a batch at its own rate is free regardless of the cooldown. That
		is only known once the live read has landed (cooldownSecondsLeft is null
		until then): before it, the rate in hand is the subgraph's, which can
		trail a recent change by the delegate.
	-->
	{#if belowBatchFloor}
		<Alert variant="error" title="Not enough collateral for a batch">
			{batchCollateralRatioMessage(loan.branchId)} Add collateral or repay debt on the Update Loan tab
			first.
		</Alert>
	{/if}

	{#if ccrBlock}
		<Alert variant="error" title="Branch collateral ratio too low">
			{ccrBlock.message}
			{ccrHint}
		</Alert>
	{/if}

	{#if rateMode === 'delegate' && !isZombie}
		<Alert variant="warning" title="Delegating is not free">
			Joining or switching a delegate always charges an upfront fee of about a week's interest on
			your whole debt, regardless of when you last changed your rate.
		</Alert>
	{:else if isInBatch && keepingRate && cooldownSecondsLeft !== null && !isZombie}
		<Alert variant="success" title="No upfront fee">
			Leaving your delegate at its current rate is free at any time. The loan keeps the rate it has
			now, and you manage it yourself from here on.
		</Alert>
	{:else if isWithinCooldown && !isZombie}
		<Alert variant="warning" title="This change is not free">
			The last rate change on this loan was under 7 days ago, so the protocol adds an upfront fee of
			about a week's interest on your whole debt. Waiting {cooldownRemaining} avoids it.
		</Alert>
	{:else if cooldownSecondsLeft === 0n && !isZombie}
		<Alert variant="success" title="No upfront fee">
			The last rate change was more than 7 days ago, so this one is free.
		</Alert>
	{/if}

	<!-- Info about interest rates -->
	<Alert variant="info" title="About Interest Rates">
		<ul>
			<li>Higher rates provide more protection against redemptions</li>
			<li>Lower rates mean less interest payments but higher redemption risk</li>
			<li>Delegating rate management lets a batch manager optimize your rate</li>
		</ul>
	</Alert>

	{#if isZombie}
		<Alert variant="warning" title="Interest rate locked">
			This loan's debt was redeemed below the 2,000 BOLD minimum, so the protocol treats it as
			inactive and rejects rate changes. On the Update Loan tab, borrow enough to bring the debt
			back to at least 2,000 BOLD, or close the loan.
		</Alert>
	{/if}

	{#if !wallet.isConnected}
		<Button type="button" variant="primary" size="lg" onclick={() => wallet.connect()}>
			Connect Wallet
		</Button>
	{:else}
		<Button type="submit" variant="primary" size="lg" disabled={!isValidChange || isSubmitting}>
			{#if isSubmitting}
				Processing...
			{:else if rateMode === 'delegate'}
				{selectedDelegate ? 'Set Delegate' : 'Select a Delegate'}
			{:else if isInBatch}
				{keepingRate ? 'Remove Delegate' : 'Remove Delegate & Set Rate'}
			{:else}
				Update Interest Rate
			{/if}
		</Button>
	{/if}
</form>

<style>
	.rate-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	.current-rate {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.current-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.current-value {
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
	}
</style>
