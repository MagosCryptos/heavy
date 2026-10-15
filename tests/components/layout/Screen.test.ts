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
		const component = mount(Screen, { target, props: { children: text('Content') } });

		const main = target.querySelector('main')!;
		expect(main.id).toBe('main-content');
		expect(main.getAttribute('tabindex')).toBe('-1');

		unmount(component);
	});

	it('renders the page content, with no header without a title or actions', () => {
		const target = document.createElement('div');
		const component = mount(Screen, { target, props: { children: text('Content') } });

		expect(target.querySelector('.content')?.textContent).toBe('Content');
		expect(target.querySelector('.header')).toBeNull();

		unmount(component);
	});

	// One static <title> named every page the same in the tab, the history and
	// a bookmark
	describe('the browser tab’s title', () => {
		const titleOf = (props: { title?: string; documentTitle?: string }) => {
			const component = mount(Screen, {
				target: document.createElement('div'),
				props: { ...props, children: text('Content') }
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
