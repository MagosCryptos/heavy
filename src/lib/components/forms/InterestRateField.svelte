<script lang="ts">
	import { protocolStats } from '$lib/stores';
	import { getRedemptionRisk } from '$lib/utils/risk';
	import { RiskBadge } from '$lib/components/display';
	import type { BranchId } from '$lib/types';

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
		onchange,
		onmodechange
	}: Props = $props();

	const uid = $props.id();
	const inputId = `${uid}-input`;
	const errorId = `${uid}-error`;

	// Interest-rate brackets back the risk/readouts. Borrow & multiply don't fetch
	// protocol stats today (only the dashboard does), so trigger a single fetch
	// when they're missing. Reading getDebtInFront tracks the brackets, so this
	// re-runs and settles once they load.
	let fetchTriggered = $state(false);
	$effect(() => {
		if (branchId === undefined || fetchTriggered) return;
		if (protocolStats.getDebtInFront(branchId, 0) === null) {
			fetchTriggered = true;
			protocolStats.fetchStats();
		}
	});

	const rateNumber = $derived(parseFloat(value));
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
				onclick={() => setMode('manual')}
			>
				Manual
			</button>
			<button
				type="button"
				class="mode-button"
				class:active={mode === 'delegate'}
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

		<div class="rate-meta">
			{#if averageRate !== null}
				<button type="button" class="avg-button" {disabled} onclick={applyAverageRate}>
					avg. {averageRate.toFixed(1)}%
				</button>
			{/if}
			{#if redemptionRisk}
				<RiskBadge level={redemptionRisk} />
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
	{:else}
		<div class="delegate-info">
			{#if delegateAddress}
				<p class="delegate-address">Managed by: {delegateAddress}</p>
			{:else}
				<p class="delegate-placeholder">Select a delegate to manage your interest rate</p>
			{/if}
		</div>
	{/if}

	{#if error}
		<span class="error" id={errorId} role="alert">{error}</span>
	{/if}
</div>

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

	.delegate-address {
		font-size: var(--text-sm);
		font-family: var(--font-mono);
		color: var(--color-content);
		margin: 0;
	}

	.delegate-placeholder {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}

	.error {
		font-size: var(--text-sm);
		color: var(--color-negative);
	}
</style>
