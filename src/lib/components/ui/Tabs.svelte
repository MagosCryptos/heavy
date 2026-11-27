<script lang="ts" module>
	/**
	 * The attributes of the element that shows the active tab's content: spread
	 * them on it, with the `panelId` the Tabs were given, and the tab that names
	 * it is the one its screen reader label comes from.
	 */
	export function tabPanel(panelId: string, active: string) {
		return { id: panelId, role: 'tabpanel', 'aria-labelledby': tabId(panelId, active) } as const;
	}

	function tabId(panelId: string, tab: string) {
		return `${panelId}-tab-${tab}`;
	}
</script>

<script lang="ts">
	interface Tab {
		id: string;
		label: string;
	}

	interface Props {
		tabs: Tab[];
		active?: string;
		onchange?: (tabId: string) => void;
		/**
		 * The id of the element that shows the active tab's content (`$props.id()`
		 * in the page), which spreads `tabPanel(panelId, active)` on it
		 */
		panelId?: string;
	}

	let { tabs, active = $bindable(tabs[0]?.id ?? ''), onchange, panelId }: Props = $props();

	let tabRefs = $state<HTMLButtonElement[]>([]);

	// If `active` matches no tab, keep an entry point in the tab order by making
	// the first tab focusable — otherwise every tab is tabindex="-1" and the
	// tablist becomes unreachable by keyboard.
	const hasActiveTab = $derived(tabs.some((t) => t.id === active));

	function selectTab(tabId: string) {
		active = tabId;
		onchange?.(tabId);
	}

	// Arrow keys move focus between tabs (roving tabindex: only the active tab is
	// a tab stop), Home/End jump to the ends, and Enter or Space (a button's own
	// click) selects the one in focus: the WAI-ARIA tablist pattern with manual
	// activation. Selecting on every arrow press made a tab that navigates, or
	// loads, run once per key.
	function handleKeydown(e: KeyboardEvent, index: number) {
		let next = -1;
		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % tabs.length;
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
			next = (index - 1 + tabs.length) % tabs.length;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = tabs.length - 1;
		else return;
		e.preventDefault();
		tabRefs[next]?.focus();
	}
</script>

<div class="tabs" role="tablist">
	{#each tabs as tab, i (tab.id)}
		<button
			type="button"
			class="tab"
			class:active={tab.id === active}
			role="tab"
			id={panelId ? tabId(panelId, tab.id) : undefined}
			aria-controls={panelId}
			aria-selected={tab.id === active}
			tabindex={tab.id === active || (!hasActiveTab && i === 0) ? 0 : -1}
			bind:this={tabRefs[i]}
			onclick={() => selectTab(tab.id)}
			onkeydown={(e) => handleKeydown(e, i)}
		>
			{tab.label}
		</button>
	{/each}
</div>

<style>
	.tabs {
		display: flex;
		gap: var(--space-4);
		padding: var(--space-4);
		background-color: var(--color-surface-secondary);
		border-radius: var(--radius-md);
	}

	.tab {
		flex: 1;
		padding: var(--space-8) var(--space-16);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
		background-color: transparent;
		border-radius: var(--radius-sm);
		transition: all var(--transition-fast);
	}

	.tab:hover {
		color: var(--color-content);
	}

	.tab.active {
		background-color: var(--color-surface);
		color: var(--color-content);
		box-shadow: var(--shadow-sm);
	}

	/* Four tabs ("Compound" the longest) overran a 390px screen by 2px */
	@media (max-width: 640px) {
		.tab {
			padding-inline: var(--space-4);
		}
	}
</style>
