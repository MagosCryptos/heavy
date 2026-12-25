<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { Path } from '$app/types';
	import { Icon, type IconName, type Theme } from '#lib/components/ui/index.js';

	interface NavItem {
		label: string;
		path: Path;
		icon: Extract<
			IconName,
			'dashboard' | 'borrow' | 'multiply' | 'earn' | 'stake' | 'redeem' | 'account'
		>;
		/** The theme of the pages it leads to, which its icon wears while it is the page's */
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
		{ label: 'Home', path: '/', icon: 'dashboard', theme: 'main' },
		{ label: 'Borrow', path: 'borrow/eth/', icon: 'borrow', theme: 'borrow' },
		{ label: 'Multiply', path: 'multiply/eth/', icon: 'multiply', theme: 'multiply' },
		{ label: 'Earn', path: 'earn/', icon: 'earn', theme: 'earn' },
		{ label: 'Stake', path: 'stake/', icon: 'stake', theme: 'stake' },
		{ label: 'Redeem', path: 'redeem/', icon: 'redeem', theme: 'main' },
		{ label: 'Account', path: 'account/', icon: 'account', theme: 'main' }
	];
</script>

<nav class="bottombar">
	{#each navItems as item (item.path)}
		<a
			href={resolve(item.path)}
			class={['nav-item', { active: isActive(item.path) }]}
			aria-current={isActive(item.path) ? 'page' : undefined}
			data-theme={item.theme}
		>
			<span class="icon">
				<Icon name={item.icon} size={24} />
			</span>
			<span class="label">{item.label}</span>
		</a>
	{/each}
</nav>

<style>
	.bottombar {
		display: none;
		position: fixed;
		bottom: 0;
		left: 0;
		right: 0;
		z-index: 50;
		background-color: var(--color-surface);
		border-top: 1px solid var(--color-border);
		padding: var(--space-8) var(--space-8);
		padding-bottom: calc(var(--space-8) + env(safe-area-inset-bottom, 0));
	}

	/* Where the top bar's links go (TopBar) */
	@media (max-width: 900px) {
		.bottombar {
			display: flex;
			justify-content: space-around;
		}
	}

	.nav-item {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-4);
		/* Seven items share a phone's width */
		flex: 1;
		min-width: 0;
		padding: var(--space-4) 0;
		text-decoration: none;
		color: var(--color-content-alt);
		transition: color var(--transition-fast);
	}

	.nav-item:hover,
	.nav-item.active {
		color: var(--color-content);
	}

	/* The page's own item: its icon on its theme's colour */
	.icon {
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--space-4) var(--space-8);
		border-radius: var(--radius-full);
		transition:
			background-color var(--transition-fast),
			color var(--transition-fast);
	}

	.nav-item.active .icon {
		color: var(--color-accent-content);
		background-color: var(--color-accent);
	}

	.nav-item.active .label {
		font-weight: var(--weight-bold);
	}

	.label {
		font-size: 10px;
		font-weight: var(--weight-medium);
	}
</style>
