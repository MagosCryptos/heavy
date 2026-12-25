<script lang="ts">
	import { protocolStats } from '#lib/state/index.js';
	import { redemptionRisk as redemptionRiskOf } from '#lib/state/loans/redemptionRisk.js';
	import { parseRatePercent, toFloat } from '#lib/utils/decimal.js';
	import { Amount, RiskBadge } from '#lib/components/display/index.js';
	import { DelegateModal } from '#lib/components/delegation/index.js';
	import RateDistributionSlider from './RateDistributionSlider.svelte';
	import type { Address, BranchId, Delegate } from '#lib/types/index.js';

	interface Props {
		/** The rate typed, in percent. A picked delegate's rate is its own, and is not written here */
		value?: string;
		mode?: 'manual' | 'delegate';
		/** The delegate picked, as the form holds it: its rate is shown from here */
		delegate?: Delegate | null;
		/** The delegate the loan is with now, for a loan already open: the picker doesn't offer it */
		loanDelegate?: Address | null;
		label?: string;
		error?: string;
		disabled?: boolean;
		// Branch + debt drive the redemption-risk pill, the BOLD/year readout and
		// the "redeemable before you" readout. Optional so existing mounts still work.
		branchId?: BranchId;
		debt?: bigint;
		// Fired when the user picks a delegate, with the whole Delegate: opening a
		// trove needs only its address, but joining or switching a batch also needs
		// its rate constraints and current rate.
		onDelegateChange?: (delegate: Delegate) => void;
		onchange?: (value: string) => void;
	}

	let {
		value = $bindable(''),
		mode = $bindable<'manual' | 'delegate'>('manual'),
		delegate = null,
		loanDelegate = null,
		label = 'Interest Rate',
		error = '',
		disabled = false,
		branchId,
		debt,
		onDelegateChange,
		onchange
	}: Props = $props();

	let showDelegateModal = $state(false);

	function handleDelegateSelect(picked: Delegate) {
		onDelegateChange?.(picked);
		showDelegateModal = false;
	}

	const uid = $props.id();
	const inputId = `${uid}-input`;
	const errorId = `${uid}-error`;

	// Interest-rate brackets back the risk pill, the BOLD/year line and the
	// "redeemable before you" line. Reading them here is what reads them.
	const bracketsMissing = $derived(branchId !== undefined && !protocolStats.hasBrackets);

	// Shown only when it is the reason the readouts are missing — a failed
	// background refresh with usable brackets still in hand is not worth saying.
	const statsError = $derived(bracketsMissing ? protocolStats.bracketsError : null);

	// The typed rate ("4,5" included) as the exact 1e18 fraction, and as a
	// percent; NaN when it isn't a number, which the readouts below treat as
	// no rate
	const rateFraction = $derived(parseRatePercent(value));
	const rateNumber = $derived(rateFraction === null ? NaN : toFloat(rateFraction, 16));
	const debtInFrontInputs = $derived(
		branchId !== undefined && rateFraction !== null
			? protocolStats.getDebtInFront(branchId, rateFraction)
			: null
	);
	const redemptionRisk = $derived(redemptionRiskOf(debtInFrontInputs));
	const debtInFrontBold = $derived(
		debtInFrontInputs ? Number(debtInFrontInputs.debtInFront) / 1e18 : null
	);
	const averageRate = $derived(
		branchId !== undefined ? protocolStats.getAverageInterestRate(branchId) : null
	);
	const boldPerYear = $derived(
		Number.isFinite(rateNumber) && debt !== undefined
			? (rateNumber / 100) * (Number(debt) / 1e18)
			: null
	);

	function fmt(n: number): string {
		return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
	}

	function handleInput(e: Event) {
		const target = e.target as HTMLInputElement;
		value = target.value;
		onchange?.(value);
	}

	function applyAverageRate() {
		if (averageRate === null) return;
		value = averageRate.toFixed(1);
		onchange?.(value);
	}

	function setMode(newMode: 'manual' | 'delegate') {
		mode = newMode;
	}
</script>

<div class={['interest-rate-field', { 'has-error': error }]}>
	<div class="header">
		<label class="label" for={inputId}>{label}</label>
		<div class="mode-toggle">
			<button
				type="button"
				class={['mode-button', { active: mode === 'manual' }]}
				aria-pressed={mode === 'manual'}
				onclick={() => setMode('manual')}
			>
				Manual
			</button>
			<button
				type="button"
				class={['mode-button', { active: mode === 'delegate' }]}
				aria-pressed={mode === 'delegate'}
				onclick={() => setMode('delegate')}
			>
				Delegate
			</button>
		</div>
	</div>

	{#if mode === 'manual'}
		<div class="input-container">
			<input
				id={inputId}
				type="text"
				inputmode="decimal"
				class="input"
				placeholder="0.00"
				{disabled}
				{value}
				aria-invalid={error ? 'true' : undefined}
				aria-describedby={error ? errorId : undefined}
				oninput={handleInput}
			/>
			<span class="suffix">%</span>
		</div>

		{#if branchId !== undefined}
			<RateDistributionSlider
				bind:value
				{branchId}
				{disabled}
				risk={redemptionRisk}
				onchange={(v) => onchange?.(v)}
			/>
		{/if}

		<div class="rate-meta">
			{#if averageRate !== null}
				<button type="button" class="avg-button" {disabled} onclick={applyAverageRate}>
					avg. {averageRate.toFixed(1)}%
				</button>
			{/if}
			{#if redemptionRisk}
				<RiskBadge level={redemptionRisk} kind="redemption" />
			{/if}
		</div>

		{#if boldPerYear !== null || debtInFrontBold !== null}
			<div class="rate-readouts">
				{#if boldPerYear !== null}
					<span class="readout">≈ {fmt(boldPerYear)} BOLD / year</span>
				{/if}
				{#if debtInFrontBold !== null}
					<span class="readout">Redeemable before you: {fmt(debtInFrontBold)} BOLD</span>
				{/if}
			</div>
		{:else}
			<p class="hint">
				Set your annual interest rate. Higher rates provide more protection from redemptions.
			</p>
		{/if}

		{#if statsError}
			<div class="stats-error" role="status">
				<span>Redemption-risk data couldn't be loaded.</span>
				<button
					type="button"
					class="retry-button"
					disabled={protocolStats.bracketsReading}
					onclick={() => protocolStats.refresh()}
				>
					{protocolStats.bracketsReading ? 'Retrying…' : 'Retry'}
				</button>
			</div>
		{/if}
	{:else}
		<div class="delegate-info">
			{#if delegate}
				<div class="delegate-selected">
					<div class="delegate-detail">
						<span class="delegate-name">{delegate.name}</span>
						<span class="delegate-address">{delegate.address}</span>
						<span class="delegate-rate">
							Rate: <Amount value={delegate.interestRate} units={16} decimals={2} suffix="%" />
						</span>
					</div>
					<button
						type="button"
						class="delegate-action"
						{disabled}
						onclick={() => (showDelegateModal = true)}
					>
						Change
					</button>
				</div>
			{:else}
				<button
					type="button"
					class="delegate-action choose"
					{disabled}
					onclick={() => (showDelegateModal = true)}
				>
					Choose a delegate
				</button>
			{/if}
		</div>
	{/if}

	{#if error}
		<span class="error" id={errorId} role="alert">{error}</span>
	{/if}
</div>

{#if branchId !== undefined}
	<DelegateModal
		{branchId}
		{loanDelegate}
		visible={showDelegateModal}
		onClose={() => (showDelegateModal = false)}
		onSelectDelegate={handleDelegateSelect}
	/>
{/if}

<style>
	.interest-rate-field {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		width: 100%;
	}

	.header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-16);
	}

	.label {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.mode-toggle {
		display: flex;
		gap: var(--space-4);
		padding: var(--space-4);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.mode-button {
		padding: var(--space-4) var(--space-12);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
		border-radius: var(--radius-sm);
		transition: all var(--transition-fast);
	}

	.mode-button:hover {
		color: var(--color-content);
	}

	.mode-button.active {
		background-color: var(--color-surface);
		color: var(--color-content);
		box-shadow: var(--shadow-sm);
	}

	.input-container {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		transition: border-color var(--transition-fast);
	}

	.input-container:focus-within {
		border-color: var(--color-accent-line);
		box-shadow: 0 0 0 1px var(--color-accent-line);
	}

	.has-error .input-container {
		border-color: var(--color-negative);
	}

	.input {
		flex: 1;
		font-size: var(--text-2xl);
		font-weight: var(--weight-medium);
		color: var(--color-content);
		background: transparent;
		border: none;
		outline: none;
		min-width: 0;
		text-align: right;
	}

	.input::placeholder {
		color: var(--color-content-alt2);
	}

	.input:disabled {
		opacity: 0.7;
		cursor: not-allowed;
	}

	.suffix {
		font-size: var(--text-2xl);
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
	}

	.hint {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}

	.rate-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-8);
	}

	.avg-button {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: inherit;
		text-decoration: underline;
		text-decoration-color: var(--color-accent-line);
		text-underline-offset: 0.2em;
		padding: var(--space-4) var(--space-8);
		border-radius: var(--radius-sm);
		transition: background-color var(--transition-fast);
	}

	.avg-button:hover:not(:disabled) {
		background-color: var(--color-surface-secondary);
	}

	.avg-button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.stats-error {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-8);
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.retry-button {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: inherit;
		text-decoration: underline;
		text-decoration-color: var(--color-accent-line);
		text-underline-offset: 0.2em;
		padding: var(--space-4) var(--space-8);
		border-radius: var(--radius-sm);
		white-space: nowrap;
		transition: background-color var(--transition-fast);
	}

	.retry-button:hover:not(:disabled) {
		background-color: var(--color-surface-secondary);
	}

	.retry-button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.rate-readouts {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	.readout {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.delegate-info {
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.delegate-selected {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-12);
	}

	.delegate-detail {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		min-width: 0;
	}

	.delegate-name {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.delegate-address {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.delegate-rate {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}

	.delegate-action {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: inherit;
		text-decoration: underline;
		text-decoration-color: var(--color-accent-line);
		text-underline-offset: 0.2em;
		white-space: nowrap;
	}

	.delegate-action.choose {
		width: 100%;
		padding: var(--space-8);
		text-align: center;
	}

	.delegate-action:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.error {
		font-size: var(--text-sm);
		color: var(--color-negative-text);
	}
</style>
