import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import { page } from '$app/state';
import BottomBar from '#lib/components/layout/BottomBar.svelte';

describe('BottomBar', () => {
	it('renders bottombar container', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const bottombar = target.querySelector('.bottombar');
		expect(bottombar).toBeTruthy();

		unmount(component);
	});

	it('renders navigation items', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const links = target.querySelectorAll('.nav-item');
		expect(links.length).toBeGreaterThan(0);

		unmount(component);
	});

	it('contains Home link', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const labels = target.querySelectorAll('.label');
		const texts = Array.from(labels).map((l) => l.textContent);
		expect(texts).toContain('Home');

		unmount(component);
	});

	it('contains Borrow link', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const labels = target.querySelectorAll('.label');
		const texts = Array.from(labels).map((l) => l.textContent);
		expect(texts).toContain('Borrow');

		unmount(component);
	});

	it('contains Earn link', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const labels = target.querySelectorAll('.label');
		const texts = Array.from(labels).map((l) => l.textContent);
		expect(texts).toContain('Earn');

		unmount(component);
	});

	it('contains Stake link', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const labels = target.querySelectorAll('.label');
		const texts = Array.from(labels).map((l) => l.textContent);
		expect(texts).toContain('Stake');

		unmount(component);
	});

	it('contains Account link', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const labels = target.querySelectorAll('.label');
		const texts = Array.from(labels).map((l) => l.textContent);
		expect(texts).toContain('Account');

		unmount(component);
	});

	it('renders icons for each nav item', () => {
		const target = document.createElement('div');
		const component = mount(BottomBar, { target });

		const icons = target.querySelectorAll('.icon');
		expect(icons.length).toBeGreaterThan(0);

		unmount(component);
	});

	describe('links and active section', () => {
		afterEach(() => {
			page.url = new URL('http://localhost/');
		});

		function render(pathname: string) {
			page.url = new URL(`http://localhost${pathname}`);
			const target = document.createElement('div');
			const component = mount(BottomBar, { target });
			const links = Array.from(target.querySelectorAll<HTMLAnchorElement>('.nav-item'));
			const active = links.filter((l) => l.classList.contains('active'));
			return { component, links, active };
		}

		it('points each item at its section', () => {
			const { component, links } = render('/');
			expect(links.map((l) => l.getAttribute('href'))).toEqual([
				'/',
				'/borrow/eth',
				'/multiply/eth',
				'/earn',
				'/stake',
				'/redeem',
				'/account'
			]);
			unmount(component);
		});

		it('marks only Home active on the root', () => {
			const { component, active } = render('/');
			expect(active.map((l) => l.getAttribute('href'))).toEqual(['/']);
			unmount(component);
		});

		it('marks the section active on a nested page, not the root', () => {
			const { component, active } = render('/borrow/wsteth');
			expect(active.map((l) => l.getAttribute('href'))).toEqual(['/borrow/eth']);
			unmount(component);
		});

		it('does not mark a section active for a lookalike prefix', () => {
			const { component, active } = render('/stakeholders');
			expect(active).toHaveLength(0);
			unmount(component);
		});
	});
});
