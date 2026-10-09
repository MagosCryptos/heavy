<script lang="ts">
	import { tick } from 'svelte';

	interface Option {
		value: string;
		label: string;
	}

	interface Props {
		options: Option[];
		value?: string;
		placeholder?: string;
		label?: string;
		disabled?: boolean;
		onchange?: (value: string) => void;
	}

	let {
		options,
		value = $bindable(''),
		placeholder = 'Select...',
		label = '',
		disabled = false,
		onchange
	}: Props = $props();

	let isOpen = $state(false);
	let buttonRef = $state<HTMLButtonElement>();
	let optionRefs = $state<HTMLButtonElement[]>([]);
	let rootRef: HTMLDivElement | undefined = $state();
	let activeIndex = $state(-1);

	const uid = $props.id();
	const listboxId = `${uid}-listbox`;
	const labelId = `${uid}-label`;
	const optionId = (i: number) => `${uid}-option-${i}`;

	const selectedOption = $derived(options.find((o) => o.value === value));

	async function open() {
		if (disabled) return;
		isOpen = true;
		const sel = options.findIndex((o) => o.value === value);
		activeIndex = sel >= 0 ? sel : 0;
		await tick();
		optionRefs[activeIndex]?.focus();
	}

	function close(focusButton = true) {
		isOpen = false;
		if (focusButton) buttonRef?.focus();
	}

	function toggle() {
		if (isOpen) close();
		else open();
	}

	function select(option: Option) {
		value = option.value;
		onchange?.(option.value);
		close();
	}

	function focusOption(i: number) {
		activeIndex = i;
		optionRefs[i]?.focus();
	}

	function onTriggerKeydown(e: KeyboardEvent) {
		if (disabled) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			open();
		}
	}

	// Roving tabindex: only the active option is a tab stop; Enter/Space fire
	// the option button's native click (select).
	function onOptionKeydown(e: KeyboardEvent, i: number) {
		switch (e.key) {
			case 'ArrowDown':
				e.preventDefault();
				focusOption(Math.min(i + 1, options.length - 1));
				break;
			case 'ArrowUp':
				e.preventDefault();
				focusOption(Math.max(i - 1, 0));
				break;
			case 'Home':
				e.preventDefault();
				focusOption(0);
				break;
			case 'End':
				e.preventDefault();
				focusOption(options.length - 1);
				break;
			case 'Escape':
				e.preventDefault();
				close();
				break;
		}
	}

	function handleClickOutside(e: MouseEvent) {
		// Check against THIS instance's root, not the `.dropdown` class, so a
		// click inside another dropdown doesn't leave this one open.
		if (isOpen && rootRef && !rootRef.contains(e.target as Node)) {
			isOpen = false;
		}
	}
</script>

<svelte:window onclick={handleClickOutside} />

<div class="dropdown" class:disabled bind:this={rootRef}>
	{#if label}
		<span class="label" id={labelId}>{label}</span>
	{/if}
	<button
		bind:this={buttonRef}
		class="trigger"
		class:open={isOpen}
		{disabled}
		onclick={toggle}
		onkeydown={onTriggerKeydown}
		aria-haspopup="listbox"
		aria-expanded={isOpen}
		aria-controls={isOpen ? listboxId : undefined}
		aria-labelledby={label ? labelId : undefined}
	>
		<span class="value" class:placeholder={!selectedOption}>
			{selectedOption?.label ?? placeholder}
		</span>
		<svg
			class="chevron"
			width="16"
			height="16"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
		>
			<polyline points="4,6 8,10 12,6" />
		</svg>
	</button>

	{#if isOpen}
		<div class="menu" role="listbox" id={listboxId} aria-labelledby={label ? labelId : undefined}>
			{#each options as option, i (option.value)}
				<button
					bind:this={optionRefs[i]}
					id={optionId(i)}
					class="option"
					class:selected={option.value === value}
					role="option"
					aria-selected={option.value === value}
					tabindex={i === activeIndex ? 0 : -1}
					onclick={() => select(option)}
					onkeydown={(e) => onOptionKeydown(e, i)}
				>
					{option.label}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.dropdown {
		position: relative;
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

	.trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-8);
		width: 100%;
		padding: var(--space-12) var(--space-16);
		font-size: var(--text-base);
		text-align: left;
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		transition: all var(--transition-fast);
	}

	.trigger:hover:not(:disabled) {
		border-color: var(--color-border-strong);
	}

	.trigger:focus {
		outline: none;
		border-color: var(--color-primary);
		box-shadow: 0 0 0 3px rgba(75, 110, 245, 0.1);
	}

	.trigger:disabled {
		background-color: var(--color-surface-secondary);
		cursor: not-allowed;
		opacity: 0.7;
	}

	.trigger.open {
		border-color: var(--color-primary);
	}

	.value {
		flex: 1;
		color: var(--color-content);
	}

	.value.placeholder {
		color: var(--color-content-alt2);
	}

	.chevron {
		color: var(--color-content-alt);
		transition: transform var(--transition-fast);
	}

	.trigger.open .chevron {
		transform: rotate(180deg);
	}

	.menu {
		position: absolute;
		top: 100%;
		left: 0;
		right: 0;
		margin-top: var(--space-4);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-lg);
		z-index: var(--z-dropdown);
		max-height: 240px;
		overflow-y: auto;
	}

	.option {
		display: block;
		width: 100%;
		padding: var(--space-12) var(--space-16);
		font-size: var(--text-base);
		text-align: left;
		color: var(--color-content);
		transition: background-color var(--transition-fast);
	}

	.option:hover,
	.option:focus-visible {
		background-color: var(--color-surface-secondary);
		outline: none;
	}

	.option.selected {
		background-color: var(--color-primary);
		color: white;
	}

	.option.selected:hover {
		background-color: var(--color-primary-hover);
	}
</style>
