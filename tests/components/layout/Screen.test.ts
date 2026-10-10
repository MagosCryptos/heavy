import { describe, it, expect } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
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

	it('renders the page content, with no header without a title or actions', () => {
		const target = document.createElement('div');
		const component = mount(Screen, { target, props: { children: text('Content') } });

		expect(target.querySelector('.content')?.textContent).toBe('Content');
		expect(target.querySelector('.header')).toBeNull();

		unmount(component);
	});
});
