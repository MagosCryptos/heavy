import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { page } from '$app/state';
import type { RouteId } from '$app/types';
import TopBar from '#lib/components/layout/TopBar.svelte';
import { wallet } from '#lib/stores/index.js';

describe('TopBar', () => {
	it('renders topbar container', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const topbar = target.querySelector('.topbar');
		expect(topbar).toBeTruthy();

		unmount(component);
	});

	it('renders logo', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const logo = target.querySelector('.logo');
		expect(logo).toBeTruthy();

		unmount(component);
	});

	it('renders navigation links', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const nav = target.querySelector('.nav');
		expect(nav).toBeTruthy();

		const links = target.querySelectorAll('.nav-link');
		expect(links.length).toBeGreaterThan(0);

		unmount(component);
	});

	it('contains Dashboard link', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const links = target.querySelectorAll('.nav-link');
		const texts = Array.from(links).map((l) => l.textContent?.trim());
		expect(texts).toContain('Dashboard');

		unmount(component);
	});

	it('contains Borrow link', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const links = target.querySelectorAll('.nav-link');
		const texts = Array.from(links).map((l) => l.textContent?.trim());
		expect(texts).toContain('Borrow');

		unmount(component);
	});

	it('contains Earn link', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const links = target.querySelectorAll('.nav-link');
		const texts = Array.from(links).map((l) => l.textContent?.trim());
		expect(texts).toContain('Earn');

		unmount(component);
	});

	it('contains Stake link', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const links = target.querySelectorAll('.nav-link');
		const texts = Array.from(links).map((l) => l.textContent?.trim());
		expect(texts).toContain('Stake');

		unmount(component);
	});

	it('renders actions section with connect wallet button', () => {
		const target = document.createElement('div');
		const component = mount(TopBar, { target });

		const actions = target.querySelector('.actions');
		expect(actions).toBeTruthy();

		// Check for button with "Connect Wallet" text
		const button = target.querySelector('.actions button');
		expect(button).toBeTruthy();
		expect(button?.textContent).toContain('Connect Wallet');

		unmount(component);
	});

	// A click on the address disconnected the wallet at once
	it('opens the wallet menu, rather than disconnecting, when the address is clicked', () => {
		const disconnect = vi.spyOn(wallet, 'disconnectWallet').mockResolvedValue();
		wallet.address = '0x1234567890123456789012345678901234567890';
		wallet.isConnected = true;
		try {
			const target = document.createElement('div');
			const component = mount(TopBar, { target });
			flushSync();

			const button = target.querySelector<HTMLButtonElement>('.wallet-button')!;
			expect(button.textContent).toContain('0x1234...7890');
			button.click();
			flushSync();

			expect(disconnect).not.toHaveBeenCalled();
			expect(button.getAttribute('aria-expanded')).toBe('true');
			unmount(component);
		} finally {
			wallet.isConnected = false;
			wallet.address = undefined;
			disconnect.mockRestore();
		}
	});

	describe('links and active section', () => {
		afterEach(() => {
			page.url = new URL('http://localhost/');
			page.route = { id: '/' };
		});

		function render(pathname: string, routeId: RouteId | null) {
			page.url = new URL(`http://localhost${pathname}`);
			page.route = { id: routeId };
			const target = document.createElement('div');
			const component = mount(TopBar, { target });
			const links = Array.from(target.querySelectorAll<HTMLAnchorElement>('.nav-link'));
			const active = links.filter((l) => l.classList.contains('active'));
			return { component, links, active };
		}

		it('points each item at its section', () => {
			const { component, links } = render('/', '/');
			expect(links.map((l) => l.getAttribute('href'))).toEqual([
				'/',
				'/borrow/eth/',
				'/multiply/eth/',
				'/earn/',
				'/stake/',
				'/redeem/',
				'/account/'
			]);
			unmount(component);
		});

		// The active section was shown by colour alone
		it('tells a screen reader which section is current', () => {
			const { component, links } = render('/earn/', '/earn');
			expect(links.map((l) => l.getAttribute('aria-current'))).toEqual([
				null,
				null,
				null,
				'page',
				null,
				null,
				null
			]);
			unmount(component);
		});

		it('marks only Dashboard active on the root', () => {
			const { component, active } = render('/', '/');
			expect(active.map((l) => l.getAttribute('href'))).toEqual(['/']);
			unmount(component);
		});

		it('marks the section active on a nested page, not the root', () => {
			const { component, active } = render('/borrow/wsteth/', '/borrow/[collateral]');
			expect(active.map((l) => l.getAttribute('href'))).toEqual(['/borrow/eth/']);
			unmount(component);
		});

		it('marks the section active when the app is served under a path prefix', () => {
			const { component, active } = render('/ipfs/bafy/earn/eth/', '/earn/[pool]');
			expect(active.map((l) => l.getAttribute('href'))).toEqual(['/earn/']);
			unmount(component);
		});

		it('marks nothing active on a URL that matches no route', () => {
			const { component, active } = render('/stakeholders/', null);
			expect(active).toHaveLength(0);
			unmount(component);
		});
	});
});
