import { describe, it, expect } from 'vitest';
import { mount, unmount, createRawSnippet, flushSync } from 'svelte';
import Screen from '#lib/components/layout/Screen.svelte';

// Typed children snippet: component tests must pass a real Snippet
const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Screen', () => {
	it('renders with title', () => {
		const target = document.createElement('div');
		const component = mount(Screen, {
			target,
			props: {
				theme: 'main',
				title: 'Borrow BOLD',
				children: text('Content')
			}
		});

		const title = target.querySelector('.title');
		expect(title?.textContent).toBe('Borrow BOLD');

		unmount(component);
	});

	it('renders with subtitle', () => {
		const target = document.createElement('div');
		const component = mount(Screen, {
			target,
			props: {
				theme: 'main',
				title: 'Borrow BOLD',
				subtitle: 'Deposit collateral to borrow',
				children: text('Content')
			}
		});

		const subtitle = target.querySelector('.subtitle');
		expect(subtitle?.textContent).toBe('Deposit collateral to borrow');

		unmount(component);
	});

	it('does not render subtitle when not provided', () => {
		const target = document.createElement('div');
		const component = mount(Screen, {
			target,
			props: {
				theme: 'main',
				title: 'Dashboard',
				children: text('Content')
			}
		});

		const subtitle = target.querySelector('.subtitle');
		expect(subtitle).toBeFalsy();

		unmount(component);
	});

	// The skip link's target: focusable by script, not in the tab order
	it('is the skip link’s target', () => {
		const target = document.createElement('div');
		const component = mount(Screen, {
			target,
			props: { theme: 'main', children: text('Content') }
		});

		const main = target.querySelector('main')!;
		expect(main.id).toBe('main-content');
		expect(main.getAttribute('tabindex')).toBe('-1');

		unmount(component);
	});

	it('renders the page content, with no header without a title', () => {
		const target = document.createElement('div');
		const component = mount(Screen, {
			target,
			props: { theme: 'main', children: text('Content') }
		});

		expect(target.querySelector('.content')?.textContent).toBe('Content');
		expect(target.querySelector('.header')).toBeNull();

		unmount(component);
	});

	// A page's theme is the document's, so the top bar and everything on the
	// page take their colours from it
	describe('the page’s theme', () => {
		const show = (theme: 'main' | 'borrow' | 'stake') => {
			const component = mount(Screen, {
				target: document.createElement('div'),
				props: { theme, title: 'A page', children: text('Content') }
			});
			flushSync();
			return component;
		};

		it('is set on the document', () => {
			const page = show('borrow');
			expect(document.documentElement.dataset.theme).toBe('borrow');
			unmount(page);
		});

		// SvelteKit makes the next page before or after it destroys the last
		// one: either way the document wears the next page's theme
		it('is the next page’s, whichever of the two pages goes first', () => {
			const first = show('borrow');
			const next = show('stake');
			unmount(first);
			expect(document.documentElement.dataset.theme).toBe('stake');
			unmount(next);

			const last = show('borrow');
			unmount(last);
			const after = show('main');
			expect(document.documentElement.dataset.theme).toBe('main');
			unmount(after);
		});

		it('opens the page on the stage, as the top bar is', () => {
			const target = document.createElement('div');
			const component = mount(Screen, {
				target,
				props: { theme: 'earn', title: 'Earn', children: text('Content') }
			});
			expect(target.querySelector('[data-stage] .title')?.textContent).toBe('Earn');
			unmount(component);
		});

		// The browser's own chrome (a phone's address bar) takes the stage's colour
		it('tells the browser the stage’s colour', () => {
			const meta = document.createElement('meta');
			meta.name = 'theme-color';
			meta.content = '#ffffff';
			document.head.append(meta);
			document.documentElement.style.setProperty('--color-stage', '#2c207f');

			const page = show('borrow');
			expect(meta.content).toBe('#2c207f');

			unmount(page);
			meta.remove();
			document.documentElement.style.removeProperty('--color-stage');
		});
	});

	// One static <title> named every page the same in the tab, the history and
	// a bookmark
	describe('the browser tab’s title', () => {
		const titleOf = (props: { title?: string; documentTitle?: string }) => {
			const component = mount(Screen, {
				target: document.createElement('div'),
				props: { theme: 'main', ...props, children: text('Content') }
			});
			flushSync();
			const title = document.title;
			unmount(component);
			return title;
		};

		it('is the heading, then the app’s name', () => {
			expect(titleOf({ title: 'Borrow BOLD' })).toBe('Borrow BOLD - MagosCryptos');
		});

		it('is the document title when the heading alone wouldn’t tell the pages apart', () => {
			expect(titleOf({ title: 'Manage Loan', documentTitle: 'Close Loan - Manage Loan' })).toBe(
				'Close Loan - Manage Loan - MagosCryptos'
			);
		});

		it('is the app’s name for a screen with no heading', () => {
			expect(titleOf({})).toBe('MagosCryptos');
		});
	});
});
