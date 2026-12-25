import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import { page } from '$app/state';
import type { RouteId } from '$app/types';
import BottomBar from '#lib/components/layout/BottomBar.svelte';

describe('BottomBar', () => {
	it('labels each section', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const labels = [...target.querySelectorAll('.nav-item .label')].map((l) => l.textContent);
		expect(labels).toEqual(['Home', 'Borrow', 'Multiply', 'Earn', 'Stake', 'Redeem', 'Account']);

		unmount(component);
	});

	// The page's own item shows its icon on its theme's colour
	it('names each item’s theme', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const themes = [...target.querySelectorAll<HTMLElement>('.nav-item')].map(
			(item) => item.dataset.theme
		);
		expect(themes).toEqual(['main', 'borrow', 'multiply', 'earn', 'stake', 'main', 'main']);

		unmount(component);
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
			const component = mount(BottomBar, { target });
			const links = Array.from(target.querySelectorAll<HTMLAnchorElement>('.nav-item'));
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

		it('marks only Home active on the root', () => {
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
