<script lang="ts">
	import { protocolStats } from '#lib/stores/index.js';
	import { getRedemptionRisk } from '#lib/utils/risk.js';
	import { parseRatePercent, toFloat } from '#lib/utils/decimal.js';
	import { RiskBadge } from '#lib/components/display/index.js';
	import { DelegateModal } from '#lib/components/delegation/index.js';
	import RateDistributionSlider from './RateDistributionSlider.svelte';
	import type { BranchId, Delegate } from '#lib/types/index.js';

	interface Props {
		value?: string;
		mode?: 'manual' | 'delegate';
		delegateAddress?: string;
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
		onmodechange?: (mode: 'manual' | 'delegate') => void;
	}

	let {
		value = $bindable(''),
		mode = $bindable<'manual' | 'delegate'>('manual'),
		delegateAddress = '',
		label = 'Interest Rate',
		error = '',
		disabled = false,
		branchId,
		debt,
		onDelegateChange,
		onchange,
		onmodechange
	}: Props = $props();

	let showDelegateModal = $state(false);
	let selectedDelegateName = $state<string | null>(null);

	function handleDelegateSelect(delegate: Delegate) {
		selectedDelegateName = delegate.name;
		// interestRate is an 18-decimal fraction; /1e16 => percent (0.055e18 -> 5.5).
		value = String(Number(delegate.interestRate) / 1e16);
		onchange?.(value);
		onDelegateChange?.(delegate);
		showDelegateModal = false;
	}

	const uid = $props.id();
	const inputId = `${uid}-input`;
	const errorId = `${uid}-error`;

	// Interest-rate brackets back the risk pill, the BOLD/year line and the
	// "redeemable before you" line. Borrow & multiply don't fetch protocol stats
	// themselves (only the dashboard does), so kick one off when they're missing.
	//
	// Gated on the store's own state rather than a local "already tried" latch.
	// The latch was set before the request resolved and never cleared, so one
	// failed fetch — or running with no subgraph configured — left every readout
	// silently absent for the life of the page, with no error and no way to try
	// again. fetchStats() clears `error` as it starts, so the retry button below
	// re-enters this cleanly.
	const bracketsMissing = $derived(
		branchId !== undefined && protocolStats.getDebtInFront(branchId, 0) === null
	);
	$effect(() => {
		if (!bracketsMissing) return;
		if (protocolStats.loading || protocolStats.lastUpdated || protocolStats.error) return;
		protocolStats.fetchStats();
	});

	// Shown only when it is the reason the readouts are missing — a failed
	// background refresh with usable brackets still in hand is not worth saying.
	const statsError = $derived(bracketsMissing ? protocolStats.error : null);

	// The typed percent ("4,5" included); NaN when it isn't a number, which
	// the readouts below treat as no rate
	const rateNumber = $derived.by(() => {
		const rate = parseRatePercent(value);
		return rate === null ? NaN : toFloat(rate, 16);
	});
	const debtInFrontInputs = $derived(
		branchId !== undefined && Number.isFinite(rateNumber)
			? protocolStats.getDebtInFront(branchId, rateNumber)
			: null
	);
	// getRedemptionRisk only ever returns low/medium/high (its declared RiskLevel
	// is wider); narrow to what RiskBadge accepts.
	const redemptionRisk = $derived(
		debtInFrontInputs && debtInFrontInputs.branchTotalDebt > 0n
			? (getRedemptionRisk(
					Number(debtInFrontInputs.debtInFront) / 1e18,
					Number(debtInFrontInputs.branchTotalDebt) / 1e18
				) as 'low' | 'medium' | 'high')
			: null
	);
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
		onmodechange?.(newMode);
	}
</script>

<div class="interest-rate-field" class:has-error={error}>
	<div class="header">
		<label class="label" for={inputId}>{label}</label>
		<div class="mode-toggle">
			<button
				type="button"
				class="mode-button"
				class:active={mode === 'manual'}
				aria-pressed={mode === 'manual'}
				onclick={() => setMode('manual')}
			>
				Manual
			</button>
			<button
				type="button"
				class="mode-button"
				class:active={mode === 'delegate'}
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
					disabled={protocolStats.loading}
					onclick={() => protocolStats.fetchStats()}
				>
					{protocolStats.loading ? 'Retrying…' : 'Retry'}
				</button>
			</div>
		{/if}
	{:else}
		<div class="delegate-info">
			{#if selectedDelegateName || delegateAddress}
				<div class="delegate-selected">
					<div class="delegate-detail">
						<span class="delegate-name">{selectedDelegateName ?? 'Delegate'}</span>
						{#if delegateAddress}
							<span class="delegate-address">{delegateAddress}</span>
						{/if}
						{#if value}
							<span class="delegate-rate">Rate: {value}%</span>
						{/if}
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
		border-color: var(--color-primary);
		box-shadow: 0 0 0 1px var(--color-primary);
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
		color: var(--color-primary);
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
		color: var(--color-primary);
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
		font-family: var(--font-mono);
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
		color: var(--color-primary);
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
