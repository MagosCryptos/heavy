<script lang="ts">
	import TokenIcon from '../ui/TokenIcon.svelte';
	import { ambiguousReading } from '#lib/utils/decimal.js';

	interface Props {
		value?: string;
		symbol: string;
		label?: string;
		secondaryValue?: string;
		maxValue?: string;
		placeholder?: string;
		error?: string;
		disabled?: boolean;
		onchange?: (value: string) => void;
		onmax?: () => void;
	}

	let {
		value = $bindable(''),
		symbol,
		label = '',
		secondaryValue = '',
		maxValue = '',
		placeholder = '0.00',
		error = '',
		disabled = false,
		onchange,
		onmax
	}: Props = $props();

	const uid = $props.id();
	const inputId = `${uid}-input`;
	const errorId = `${uid}-error`;
	const readingId = `${uid}-reading`;

	// "1,000" is 1, not a thousand: say how the text is read
	const reading = $derived(error ? null : ambiguousReading(value));

	function handleInput(e: Event) {
		const target = e.target as HTMLInputElement;
		value = target.value;
		onchange?.(value);
	}

	function handleMax() {
		if (maxValue) {
			value = maxValue;
			onchange?.(maxValue);
		}
		onmax?.();
	}
</script>

<div class="amount-input" class:has-error={error}>
	{#if label}
		<label class="label" for={inputId}>{label}</label>
	{/if}
	<div class="input-container">
		<div class="input-row">
			<input
				id={inputId}
				type="text"
				inputmode="decimal"
				class="input"
				{placeholder}
				{disabled}
				{value}
				aria-label={label ? undefined : symbol}
				aria-invalid={error ? 'true' : undefined}
				aria-describedby={error ? errorId : reading ? readingId : undefined}
				oninput={handleInput}
			/>
			<div class="token">
				<TokenIcon {symbol} size="sm" />
				<span class="symbol">{symbol}</span>
			</div>
		</div>
		<div class="footer">
			{#if secondaryValue}
				<span class="secondary">{secondaryValue}</span>
			{:else}
				<span></span>
			{/if}
			{#if maxValue}
				<button type="button" class="max-button" onclick={handleMax} {disabled}> Max </button>
			{/if}
		</div>
	</div>
	{#if reading}
		<span class="reading" id={readingId}>Reads as {reading} {symbol}</span>
	{/if}
	{#if error}
		<span class="error" id={errorId} role="alert">{error}</span>
	{/if}
</div>

<style>
	.amount-input {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		width: 100%;
	}

	.label {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.input-container {
		display: flex;
		flex-direction: column;
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		transition: border-color var(--transition-fast);
	}

	/* The 1px border plus a 1px ring: a border colour change alone was too
	   faint to see where focus is */
	.input-container:focus-within {
		border-color: var(--color-primary);
		box-shadow: 0 0 0 1px var(--color-primary);
	}

	.reading {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.has-error .input-container {
		border-color: var(--color-negative);
	}

	.input-row {
		display: flex;
		align-items: center;
		gap: var(--space-12);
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
	}

	.input::placeholder {
		color: var(--color-content-alt2);
	}

	.input:disabled {
		opacity: 0.7;
		cursor: not-allowed;
	}

	.token {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-8) var(--space-12);
		background-color: var(--color-surface);
		border-radius: var(--radius-full);
	}

	.symbol {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-top: var(--space-8);
	}

	.secondary {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.max-button {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-primary);
		padding: var(--space-4) var(--space-8);
		border-radius: var(--radius-sm);
		transition: background-color var(--transition-fast);
	}

	.max-button:hover:not(:disabled) {
		background-color: var(--color-surface);
	}

	.max-button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.error {
		font-size: var(--text-sm);
		color: var(--color-negative-text);
	}
</style>
