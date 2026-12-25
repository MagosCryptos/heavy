<script lang="ts">
	type Props = {
		checked?: boolean;
		label?: string;
		/** The accessible name when there is no visible label */
		ariaLabel?: string;
		disabled?: boolean;
		onchange?: (checked: boolean) => void;
	};

	let {
		checked = $bindable(false),
		label = '',
		ariaLabel = '',
		disabled = false,
		onchange
	}: Props = $props();

	// `bind:checked` already updates `checked`; just forward the new value.
	function handleChange() {
		onchange?.(checked);
	}
</script>

<label class={['checkbox', { disabled }]}>
	<input
		type="checkbox"
		bind:checked
		aria-label={label ? undefined : ariaLabel || undefined}
		{disabled}
		onchange={handleChange}
	/>
	<span class="checkmark"></span>
	{#if label}
		<span class="label">{label}</span>
	{/if}
</label>

<style>
	.checkbox {
		display: flex;
		align-items: flex-start;
		gap: var(--space-12);
		cursor: pointer;
		user-select: none;
	}

	.checkbox.disabled {
		cursor: not-allowed;
		opacity: 0.5;
	}

	.checkbox input {
		position: absolute;
		opacity: 0;
		width: 0;
		height: 0;
	}

	.checkmark {
		flex-shrink: 0;
		width: 20px;
		height: 20px;
		border: 2px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background-color: var(--color-surface);
		transition: all var(--transition-fast);
		position: relative;
	}

	.checkbox:hover:not(.disabled) .checkmark {
		border-color: var(--color-accent-line);
	}

	.checkbox input:checked + .checkmark {
		background-color: var(--color-accent-line);
		border-color: var(--color-accent-line);
	}

	.checkbox input:checked + .checkmark::after {
		content: '';
		position: absolute;
		left: 6px;
		top: 2px;
		width: 5px;
		height: 10px;
		border: solid var(--color-surface);
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
	}

	.checkbox input:focus-visible + .checkmark {
		outline: 2px solid var(--color-accent-line);
		outline-offset: 2px;
	}

	.label {
		font-size: var(--text-sm);
		color: var(--color-content);
		line-height: 1.4;
	}
</style>
