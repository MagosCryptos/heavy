<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { Path } from '$app/types';
	import { Icon, type IconName } from '#lib/components/ui/index.js';

	interface NavItem {
		label: string;
		path: Path;
		icon: Extract<
			IconName,
			'dashboard' | 'borrow' | 'multiply' | 'earn' | 'stake' | 'redeem' | 'account'
		>;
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
		{ label: 'Home', path: '/', icon: 'dashboard' },
		{ label: 'Borrow', path: 'borrow/eth/', icon: 'borrow' },
		{ label: 'Multiply', path: 'multiply/eth/', icon: 'multiply' },
		{ label: 'Earn', path: 'earn/', icon: 'earn' },
		{ label: 'Stake', path: 'stake/', icon: 'stake' },
		{ label: 'Redeem', path: 'redeem/', icon: 'redeem' },
		{ label: 'Account', path: 'account/', icon: 'account' }
	];

	let { navItems = defaultNavItems }: Props = $props();
</script>

<nav class="bottombar">
	{#each navItems as item (item.path)}
		<a
			href={resolve(item.path)}
			class="nav-item"
			class:active={isActive(item.path)}
			aria-current={isActive(item.path) ? 'page' : undefined}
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
		padding: var(--space-8) var(--space-16);
		padding-bottom: calc(var(--space-8) + env(safe-area-inset-bottom, 0));
	}

	@media (max-width: 768px) {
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
		padding: var(--space-8);
		text-decoration: none;
		color: var(--color-content-alt);
		transition: color var(--transition-fast);
	}

	.nav-item:hover,
	.nav-item.active {
		color: var(--color-primary);
	}

	.icon {
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.label {
		font-size: 10px;
		font-weight: var(--weight-medium);
	}
</style>
