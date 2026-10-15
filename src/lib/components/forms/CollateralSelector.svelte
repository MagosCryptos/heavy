<script lang="ts">
	import { tick } from 'svelte';
	import TokenIcon from '../ui/TokenIcon.svelte';
	import { liquityStats } from '#lib/stores/index.js';
	import { findBranch } from '#lib/web3/env.js';
	import { getBranchMCR } from '#lib/utils/risk.js';
	import type { CollateralSymbol } from '#lib/types/index.js';

	interface Collateral {
		symbol: string;
		name: string;
		// Average borrow rate on the branch, e.g. "3.4%"
		avgRate?: string;
		maxLtv?: string;
	}

	interface Props {
		collaterals?: Collateral[];
		value?: string;
		label?: string;
		disabled?: boolean;
		onchange?: (symbol: string) => void;
	}

	const defaultCollaterals: Collateral[] = [
		{ symbol: 'ETH', name: 'Ethereum' },
		{ symbol: 'rETH', name: 'Rocket Pool ETH' },
		{ symbol: 'wstETH', name: 'Lido Staked ETH' }
	];

	// What a loan can borrow against its collateral before it is liquidated: the
	// reciprocal of the branch's minimum collateral ratio
	function maxLtvOf(symbol: string): string | undefined {
		const branch = findBranch(symbol.toUpperCase());
		return branch ? `${(100 / getBranchMCR(branch.id)).toFixed(1)}%` : undefined;
	}

	let {
		collaterals: collateralsProp,
		value = $bindable('ETH'),
		label = 'Collateral',
		disabled = false,
		onchange
	}: Props = $props();

	// Without a list from the caller, each branch shows its live average
	// borrow rate from the stats API, and nothing until that has loaded
	const collaterals = $derived(
		collateralsProp ??
			defaultCollaterals.map((c) => {
				const withLtv = { ...c, maxLtv: maxLtvOf(c.symbol) };
				const rate = liquityStats.getAvgInterestRate(c.symbol.toUpperCase() as CollateralSymbol);
				return rate === null ? withLtv : { ...withLtv, avgRate: `${rate.toFixed(1)}%` };
			})
	);

	let isOpen = $state(false);
	let buttonRef = $state<HTMLButtonElement>();
	let optionRefs = $state<HTMLButtonElement[]>([]);
	let rootRef: HTMLDivElement | undefined = $state();
	let activeIndex = $state(-1);

	const uid = $props.id();
	const listboxId = `${uid}-listbox`;
	const labelId = `${uid}-label`;
	// The trigger's name is the label plus the selected collateral: with the
	// label alone, the value was never announced
	const valueId = `${uid}-value`;
	const optionId = (i: number) => `${uid}-option-${i}`;

	// Match case-insensitively: callers pass canonical uppercase symbols
	// ('WSTETH'/'RETH') while the display list uses mixed case ('wstETH'/'rETH').
	const symbolEq = (a?: string, b?: string) => a?.toLowerCase() === b?.toLowerCase();
	const selectedCollateral = $derived(collaterals.find((c) => symbolEq(c.symbol, value)));

	async function open() {
		if (disabled) return;
		isOpen = true;
		const sel = collaterals.findIndex((c) => symbolEq(c.symbol, value));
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

	function select(collateral: Collateral) {
		value = collateral.symbol;
		onchange?.(collateral.symbol);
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
				focusOption(Math.min(i + 1, collaterals.length - 1));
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
				focusOption(collaterals.length - 1);
				break;
			case 'Escape':
				e.preventDefault();
				close();
				break;
		}
	}

	function handleClickOutside(e: MouseEvent) {
		// Check against THIS instance's root, not the `.collateral-selector`
		// class, so a click in another selector doesn't leave this one open.
		if (isOpen && rootRef && !rootRef.contains(e.target as Node)) {
			isOpen = false;
		}
	}
</script>

<svelte:window onclick={handleClickOutside} />

<div class="collateral-selector" class:disabled bind:this={rootRef}>
	{#if label}
		<span class="label" id={labelId}>{label}</span>
	{/if}
	<button
		type="button"
		bind:this={buttonRef}
		class="trigger"
		class:open={isOpen}
		{disabled}
		onclick={toggle}
		onkeydown={onTriggerKeydown}
		aria-haspopup="listbox"
		aria-expanded={isOpen}
		aria-controls={isOpen ? listboxId : undefined}
		aria-labelledby={label ? `${labelId} ${valueId}` : undefined}
	>
		{#if selectedCollateral}
			<div class="selected">
				<TokenIcon symbol={selectedCollateral.symbol} size="md" />
				<div class="info" id={valueId}>
					<span class="name">{selectedCollateral.name}</span>
					<span class="symbol">{selectedCollateral.symbol}</span>
				</div>
			</div>
		{/if}
		<svg
			class="chevron"
			width="20"
			height="20"
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
		>
			<polyline points="5,8 10,13 15,8" />
		</svg>
	</button>

	{#if isOpen}
		<div class="menu" role="listbox" id={listboxId} aria-labelledby={label ? labelId : undefined}>
			{#each collaterals as collateral, i (collateral.symbol)}
				<button
					type="button"
					bind:this={optionRefs[i]}
					id={optionId(i)}
					class="option"
					class:selected={symbolEq(collateral.symbol, value)}
					role="option"
					aria-selected={symbolEq(collateral.symbol, value)}
					tabindex={i === activeIndex ? 0 : -1}
					onclick={() => select(collateral)}
					onkeydown={(e) => onOptionKeydown(e, i)}
				>
					<TokenIcon symbol={collateral.symbol} size="md" />
					<div class="option-info">
						<div class="option-main">
							<span class="option-name">{collateral.name}</span>
							<span class="option-symbol">{collateral.symbol}</span>
						</div>
						{#if collateral.avgRate || collateral.maxLtv}
							<div class="option-meta">
								{#if collateral.avgRate}
									<span>Avg rate: {collateral.avgRate}</span>
								{/if}
								{#if collateral.maxLtv}
									<span>Max LTV: {collateral.maxLtv}</span>
								{/if}
							</div>
						{/if}
					</div>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.collateral-selector {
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
		gap: var(--space-12);
		width: 100%;
		padding: var(--space-12) var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		transition: all var(--transition-fast);
	}

	.trigger:hover:not(:disabled) {
		border-color: var(--color-border-strong);
	}

	.trigger:focus {
		outline: none;
		border-color: var(--color-primary);
	}

	.trigger:focus-visible {
		box-shadow: 0 0 0 1px var(--color-primary);
	}

	.trigger:disabled {
		opacity: 0.7;
		cursor: not-allowed;
	}

	.trigger.open {
		border-color: var(--color-primary);
	}

	.selected {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	.info {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
	}

	.name {
		font-size: var(--text-base);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.symbol {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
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
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-lg);
		z-index: var(--z-dropdown);
		overflow: hidden;
	}

	.option {
		display: flex;
		align-items: center;
		gap: var(--space-12);
		width: 100%;
		padding: var(--space-12) var(--space-16);
		text-align: left;
		transition: background-color var(--transition-fast);
	}

	.option:hover,
	.option:focus-visible {
		background-color: var(--color-surface-secondary);
		outline: none;
	}

	.option.selected {
		background-color: var(--color-surface-secondary);
	}

	.option-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.option-main {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}

	.option-name {
		font-size: var(--text-base);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.option-symbol {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.option-meta {
		display: flex;
		gap: var(--space-16);
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}
</style>
