import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import AppShell from '$lib/components/layout/AppShell.svelte';
import { safetyMode, shutdown, subgraphHealth, rpcHealth } from '$lib/stores';

const mainContent = createRawSnippet(() => ({ render: () => '<span>Main content</span>' }));

function resetBannerStores() {
	safetyMode.branchStatuses = [];
	shutdown.branchStatuses = [];
	subgraphHealth.clearError();
	rpcHealth.isDown = false;
}

describe('AppShell', () => {
	beforeEach(resetBannerStores);
	afterEach(resetBannerStores);

	it('renders app-shell container', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: {
				children: () => document.createTextNode('Main content')
			}
		});

		const shell = target.querySelector('.app-shell');
		expect(shell).toBeTruthy();

		unmount(component);
	});

	it('renders TopBar component', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: {
				children: () => document.createTextNode('Main content')
			}
		});

		const topbar = target.querySelector('.topbar');
		expect(topbar).toBeTruthy();

		unmount(component);
	});

	it('renders BottomBar component', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: {
				children: () => document.createTextNode('Main content')
			}
		});

		const bottombar = target.querySelector('.bottombar');
		expect(bottombar).toBeTruthy();

		unmount(component);
	});

	it('renders main content area', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: {
				children: () => document.createTextNode('Main content')
			}
		});

		const main = target.querySelector('.main');
		expect(main).toBeTruthy();

		unmount(component);
	});

	it('has correct layout structure', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: {
				children: () => document.createTextNode('Main content')
			}
		});

		const shell = target.querySelector('.app-shell');
		expect(shell?.children.length).toBeGreaterThanOrEqual(2);

		unmount(component);
	});

	it('renders no banners when all stores are inactive', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		expect(target.querySelectorAll('.info-banner')).toHaveLength(0);

		unmount(component);
	});

	it('renders active banners above the top bar', () => {
		subgraphHealth.setError('fetch failed');

		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const banner = target.querySelector('.info-banner');
		const topbar = target.querySelector('.topbar');
		expect(banner).toBeTruthy();
		expect(topbar).toBeTruthy();
		// Banner precedes the top bar in DOM order
		expect(
			banner!.compareDocumentPosition(topbar!) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();

		unmount(component);
	});

	it('renders the RPC banner when the RPC is down', () => {
		rpcHealth.isDown = true;

		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const banners = [...target.querySelectorAll('.info-banner')];
		expect(banners).toHaveLength(1);
		expect(banners[0]?.textContent).toContain('RPC connection error');

		unmount(component);
	});

	it('stacks banners in rpc -> subgraph -> safety -> shutdown order', () => {
		rpcHealth.isDown = true;
		subgraphHealth.setError('fetch failed');
		safetyMode.branchStatuses = [
			{ branchId: 1, symbol: 'WSTETH', tcr: 1.4, ccr: 1.6, isBelowCcr: true }
		];
		shutdown.branchStatuses = [
			{ branchId: 0, symbol: 'ETH', shutdownTime: 1750000000, isShutdown: true }
		];

		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const banners = [...target.querySelectorAll('.info-banner')];
		expect(banners).toHaveLength(4);
		expect(banners[0]?.textContent).toContain('RPC connection error');
		expect(banners[1]?.textContent).toContain('The Graph');
		expect(banners[2]?.textContent).toContain('Safety Mode');
		expect(banners[3]?.textContent).toContain('Shutdown Mode');

		unmount(component);
	});
});
