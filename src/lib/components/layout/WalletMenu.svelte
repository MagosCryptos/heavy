<script lang="ts">
	import { tick } from 'svelte';
	import { wallet } from '#lib/stores/index.js';
	import { getAddressExplorerUrl } from '#lib/internals/protocol/explorer.js';

	// The connected address in the top bar opens this menu. Clicking the address
	// used to disconnect at once, with no confirmation. A menu button in the
	// WAI-ARIA pattern: arrow keys move between items, Escape closes and puts
	// focus back on the trigger.

	const uid = $props.id();
	const menuId = `${uid}-menu`;

	let open = $state(false);
	let copied = $state(false);
	let root: HTMLDivElement | undefined = $state();
	let trigger: HTMLButtonElement | undefined = $state();
	let copyTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => () => clearTimeout(copyTimer));

	function items(): HTMLElement[] {
		return [...(root?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
	}

	async function openMenu(focus: 'first' | 'last' = 'first') {
		open = true;
		await tick();
		const list = items();
		(focus === 'first' ? list[0] : list[list.length - 1])?.focus();
	}

	function closeMenu(returnFocus = true) {
		open = false;
		copied = false;
		if (returnFocus) trigger?.focus();
	}

	// Enter and Space reach onclick as the button's own click
	function onTriggerKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			void openMenu('first');
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			void openMenu('last');
		}
	}

	function onMenuKeydown(e: KeyboardEvent) {
		const list = items();
		const index = list.indexOf(document.activeElement as HTMLElement);
		const move = (to: number) => {
			e.preventDefault();
			list[(to + list.length) % list.length]?.focus();
		};
		switch (e.key) {
			case 'ArrowDown':
				return move(index + 1);
			case 'ArrowUp':
				return move(index - 1);
			case 'Home':
				return move(0);
			case 'End':
				return move(list.length - 1);
			case 'Escape':
				e.preventDefault();
				return closeMenu();
			case 'Tab':
				return closeMenu(false);
		}
	}

	function onWindowClick(e: MouseEvent) {
		if (open && root && !root.contains(e.target as Node)) closeMenu(false);
	}

	async function copyAddress() {
		if (!wallet.address) return;
		try {
			await navigator.clipboard.writeText(wallet.address);
			copied = true;
			clearTimeout(copyTimer);
			copyTimer = setTimeout(() => (copied = false), 2000);
		} catch (error) {
			// Denied permission or an insecure context: don't claim it worked
			console.error('Failed to copy address:', error);
		}
	}

	function disconnect() {
		closeMenu(false);
		wallet.disconnectWallet();
	}
</script>

<svelte:window onclick={onWindowClick} />

<div class="wallet-menu" bind:this={root}>
	<button
		bind:this={trigger}
		type="button"
		class="wallet-button"
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls={open ? menuId : undefined}
		onclick={() => (open ? closeMenu() : openMenu())}
		onkeydown={onTriggerKeydown}
	>
		<span class="wallet-address">{wallet.shortAddress}</span>
		{#if wallet.formattedEthBalance}
			<span class="wallet-balance">{wallet.formattedEthBalance} ETH</span>
		{/if}
	</button>

	{#if open && wallet.address}
		<div class="menu" role="menu" id={menuId} tabindex="-1" onkeydown={onMenuKeydown}>
			<button type="button" role="menuitem" tabindex="-1" class="item" onclick={copyAddress}>
				{copied ? 'Address copied' : 'Copy address'}
			</button>
			<a
				role="menuitem"
				tabindex="-1"
				class="item"
				href={getAddressExplorerUrl(wallet.address)}
				target="_blank"
				rel="noopener noreferrer"
				onclick={() => closeMenu(false)}
			>
				View on explorer ↗
			</a>
			<button type="button" role="menuitem" tabindex="-1" class="item danger" onclick={disconnect}>
				Disconnect
			</button>
		</div>
	{/if}
</div>

<style>
	.wallet-menu {
		position: relative;
	}

	.wallet-button {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-8) var(--space-16);
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		cursor: pointer;
		transition: all var(--transition-fast);
	}

	.wallet-button:hover {
		background-color: var(--color-surface);
		border-color: var(--color-content-alt);
	}

	.wallet-address {
		font-family: var(--font-mono);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.wallet-balance {
		font-size: var(--text-xs);
		color: var(--color-content-alt);
	}

	.menu {
		position: absolute;
		top: calc(100% + var(--space-4));
		right: 0;
		z-index: 60;
		display: flex;
		flex-direction: column;
		min-width: 200px;
		padding: var(--space-4);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-md);
	}

	.item {
		display: block;
		width: 100%;
		padding: var(--space-8) var(--space-12);
		font-size: var(--text-sm);
		text-align: left;
		text-decoration: none;
		color: var(--color-content);
		background: none;
		border: none;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.item:hover,
	.item:focus-visible {
		background-color: var(--color-surface-secondary);
	}

	.item.danger {
		color: var(--color-error-text);
	}

	/* With the balance, the button pushed a 375px page sideways */
	@media (max-width: 480px) {
		.wallet-balance {
			display: none;
		}
	}
</style>
