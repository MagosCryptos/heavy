<script lang="ts">
	interface Props {
		value?: string;
		type?: 'text' | 'number' | 'email' | 'password';
		placeholder?: string;
		label?: string;
		/** The accessible name when there is no visible label */
		ariaLabel?: string;
		error?: string;
		disabled?: boolean;
		readonly?: boolean;
		id?: string;
		oninput?: (e: Event) => void;
		onchange?: (e: Event) => void;
	}

	let {
		value = $bindable(''),
		type = 'text',
		placeholder = '',
		label = '',
		ariaLabel = '',
		error = '',
		disabled = false,
		readonly = false,
		id = '',
		oninput,
		onchange
	}: Props = $props();

	// $props.id() is stable across SSR and hydration (unlike Math.random),
	// so the label's `for` keeps matching the input after hydration.
	const uid = $props.id();
	const inputId = $derived(id || uid);
	const errorId = $derived(`${inputId}-error`);
</script>

<div class="input-wrapper" class:has-error={error}>
	{#if label}
		<label for={inputId} class="label">{label}</label>
	{/if}
	<input
		id={inputId}
		class="input"
		{type}
		{placeholder}
		aria-label={label ? undefined : ariaLabel || undefined}
		aria-invalid={error ? 'true' : undefined}
		aria-describedby={error ? errorId : undefined}
		{disabled}
		{readonly}
		bind:value
		{oninput}
		{onchange}
	/>
	{#if error}
		<span class="error" id={errorId} role="alert">{error}</span>
	{/if}
</div>

<style>
	.input-wrapper {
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

	.input {
		width: 100%;
		padding: var(--space-12) var(--space-16);
		font-size: var(--text-base);
		color: var(--color-content);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		transition: border-color var(--transition-fast);
		outline: none;
	}

	.input::placeholder {
		color: var(--color-content-alt2);
	}

	.input:hover:not(:disabled) {
		border-color: var(--color-border-strong);
	}

	.input:focus {
		border-color: var(--color-primary);
		box-shadow: 0 0 0 1px var(--color-primary);
	}

	.input:disabled {
		background-color: var(--color-surface-secondary);
		cursor: not-allowed;
		opacity: 0.7;
	}

	.input:read-only {
		background-color: var(--color-surface-secondary);
	}

	.has-error .input {
		border-color: var(--color-negative);
	}

	.has-error .input:focus {
		box-shadow: 0 0 0 3px rgba(255, 59, 48, 0.1);
	}

	.error {
		font-size: var(--text-sm);
		color: var(--color-negative-text);
	}
</style>
