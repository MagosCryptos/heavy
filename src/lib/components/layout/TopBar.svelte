<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { Path } from '$app/types';
	import Button from '../ui/Button.svelte';
	import type { Theme } from '../ui/theme.js';
	import WalletMenu from './WalletMenu.svelte';
	import { wallet } from '#lib/state/index.js';

	interface NavItem {
		label: string;
		path: Path;
		/** The theme of the pages it leads to, which the link shows under the pointer */
		theme: Theme;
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

	const navItems: NavItem[] = [
		{ label: 'Dashboard', path: '/', theme: 'main' },
		{ label: 'Borrow', path: 'borrow/eth/', theme: 'borrow' },
		{ label: 'Multiply', path: 'multiply/eth/', theme: 'multiply' },
		{ label: 'Earn', path: 'earn/', theme: 'earn' },
		{ label: 'Stake', path: 'stake/', theme: 'stake' },
		{ label: 'Redeem', path: 'redeem/', theme: 'main' },
		{ label: 'Account', path: 'account/', theme: 'main' }
	];

	function handleConnect() {
		wallet.connect();
	}
</script>

<!-- Part of the page's stage: the bar and the band the page opens with are
     one piece of the theme's colour -->
<header class="topbar" data-stage>
	<div class="container">
		<a href={resolve('/')} class="logo">
			<span class="logo-text">BOLD.MagosCryptos.dev</span>
		</a>

		<nav class="nav">
			{#each navItems as item (item.path)}
				<a
					href={resolve(item.path)}
					class={['nav-link', { active: isActive(item.path) }]}
					aria-current={isActive(item.path) ? 'page' : undefined}
					data-theme={item.theme}
				>
					{item.label}
				</a>
			{/each}
		</nav>

		<div class="actions">
			{#if wallet.isConnected && wallet.shortAddress}
				<WalletMenu />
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
		border-bottom: 1px solid var(--color-stage-raised);
		height: var(--header-height);
		transition:
			background-color var(--transition-slow),
			color var(--transition-slow),
			border-color var(--transition-slow);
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
		font-family: var(--font-display);
		font-size: var(--text-xl);
		font-weight: var(--weight-bold);
		letter-spacing: -0.01em;
		color: inherit;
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
		/* The bar's own text colour: a link names its own theme, and that
		   theme's colours are for the pointer only */
		color: inherit;
		text-decoration: none;
		border-radius: var(--radius-full);
		transition:
			background-color var(--transition-fast),
			color var(--transition-fast);
	}

	/* Under the pointer a link wears the theme of the pages it leads to */
	.nav-link:hover {
		color: var(--color-accent-content);
		background-color: var(--color-accent);
	}

	/* The page's own link is the stage inverted. Its theme is the page's, so
	   the stage it names is the one it stands on */
	.nav-link.active {
		color: var(--color-stage);
		background-color: var(--color-stage-content);
	}

	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-12);
	}

	/* A narrower window: the name, the links and the wallet draw in */
	@media (max-width: 1100px) {
		.container {
			gap: var(--space-16);
		}

		.logo-text {
			font-size: var(--text-base);
		}

		.nav {
			gap: var(--space-2);
		}

		.nav-link {
			padding-inline: 10px;
		}
	}

	/* Below this the bottom bar is the navigation (BottomBar, and the footer's
	   room for it in AppShell, turn at the same width) */
	@media (max-width: 900px) {
		.nav {
			display: none;
		}
	}

	/* A phone: the name beside the wallet's button */
	@media (max-width: 480px) {
		.container {
			gap: var(--space-12);
			padding: 0 var(--space-16);
		}

		.logo-text {
			font-size: var(--text-sm);
		}
	}
</style>
