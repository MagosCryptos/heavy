import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, createRawSnippet, flushSync } from 'svelte';
import AppShell from '#lib/components/layout/AppShell.svelte';
import { safetyMode, shutdown, subgraphHealth, rpcHealth } from '#lib/stores/index.js';
import { txContext } from '#lib/transactions/context.svelte.js';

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
			props: { children: mainContent }
		});

		const shell = target.querySelector('.app-shell');
		expect(shell).toBeTruthy();

		unmount(component);
	});

	it('renders TopBar component', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const topbar = target.querySelector('.topbar');
		expect(topbar).toBeTruthy();

		unmount(component);
	});

	it('renders BottomBar component', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const bottombar = target.querySelector('.bottombar');
		expect(bottombar).toBeTruthy();

		unmount(component);
	});

	it('renders main content area', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const main = target.querySelector('.main');
		expect(main).toBeTruthy();

		unmount(component);
	});

	it('has correct layout structure', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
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

	// Each page mounted its own modal, so leaving the page mid-flow (browser
	// Back, say) left the flow running with nothing on screen, and the
	// wallet then prompted for step 2 with no context
	it('shows the transaction modal itself, whatever page is inside it', async () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		await txContext.startFlow(
			{ flowId: 'test', account: '0x1111111111111111111111111111111111111111' } as never,
			{
				title: 'Test flow',
				getSteps: async () => [{ id: 's1', label: 'Step 1', execute: async () => '0x' as const }],
				getSuccessMessage: () => 'done'
			}
		);
		flushSync();

		expect(target.querySelector('[role="dialog"]')?.textContent).toContain('Test flow');

		txContext.dismiss();
		unmount(component);
	});
});
