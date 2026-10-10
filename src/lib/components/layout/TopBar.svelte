<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { Path } from '$app/types';
	import Button from '../ui/Button.svelte';
	import { wallet } from '#lib/stores/index.js';

	interface NavItem {
		label: string;
		path: Path;
	}

	// A nav item is active when the current route is in its section: exact match
	// for the dashboard, first segment (e.g. /borrow/[collateral]) for the rest.
	// The route ID, unlike the pathname, doesn't carry the hosting prefix (an IPFS
	// gateway serves the app under /ipfs/<cid>/) or the trailing slash.
	function isActive(path: Path): boolean {
		const routeId = page.route.id;
		if (path === '/') return routeId === '/';
		const section = '/' + path.split('/')[0];
		return routeId === section || !!routeId?.startsWith(section + '/');
	}

	interface Props {
		navItems?: NavItem[];
	}

	const defaultNavItems: NavItem[] = [
		{ label: 'Dashboard', path: '/' },
		{ label: 'Borrow', path: 'borrow/eth/' },
		{ label: 'Multiply', path: 'multiply/eth/' },
		{ label: 'Earn', path: 'earn/' },
		{ label: 'Stake', path: 'stake/' },
		{ label: 'Redeem', path: 'redeem/' },
		{ label: 'Account', path: 'account/' }
	];

	let { navItems = defaultNavItems }: Props = $props();

	function handleConnect() {
		wallet.connect();
	}

	function handleDisconnect() {
		wallet.disconnectWallet();
	}
</script>

<header class="topbar">
	<div class="container">
		<a href={resolve('/')} class="logo">
			<span class="logo-text">MagosCryptos</span>
		</a>

		<nav class="nav">
			{#each navItems as item (item.path)}
				<a
					href={resolve(item.path)}
					class="nav-link"
					class:active={isActive(item.path)}
					aria-current={isActive(item.path) ? 'page' : undefined}
				>
					{item.label}
				</a>
			{/each}
		</nav>

		<div class="actions">
			{#if wallet.isConnected && wallet.shortAddress}
				<button class="wallet-button" onclick={handleDisconnect}>
					<span class="wallet-address">{wallet.shortAddress}</span>
					{#if wallet.formattedEthBalance}
						<span class="wallet-balance">{wallet.formattedEthBalance} ETH</span>
					{/if}
				</button>
			{:else}
				<Button
					variant="primary"
					size="sm"
					onclick={handleConnect}
					disabled={wallet.isConnecting || wallet.isReconnecting}
				>
					{#if wallet.isConnecting || wallet.isReconnecting}
						Connecting...
					{:else}
						Connect Wallet
					{/if}
				</Button>
			{/if}
		</div>
	</div>
</header>

<style>
	.topbar {
		position: sticky;
		top: 0;
		z-index: 50;
		background-color: var(--color-surface);
		border-bottom: 1px solid var(--color-border);
		height: var(--header-height);
	}

	.container {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-24);
		max-width: var(--content-max-width);
		height: 100%;
		margin: 0 auto;
		padding: 0 var(--space-24);
	}

	.logo {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		text-decoration: none;
	}

	.logo-text {
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
		color: var(--color-primary);
	}

	.nav {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}

	.nav-link {
		padding: var(--space-8) var(--space-16);
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content-alt);
		text-decoration: none;
		border-radius: var(--radius-md);
		transition: all var(--transition-fast);
	}

	.nav-link:hover {
		color: var(--color-content);
		background-color: var(--color-surface-secondary);
	}

	.nav-link.active {
		color: var(--color-primary);
		background-color: rgba(75, 110, 245, 0.1);
	}

	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-12);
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

	/* Hide nav on mobile */
	@media (max-width: 768px) {
		.nav {
			display: none;
		}
	}
</style>
