import { describe, it, expect, vi } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import Button from '#lib/components/ui/Button.svelte';

// Typed children snippet: component tests must pass a real Snippet
const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Button', () => {
	// Inside a form, a button without a type submits it
	it('is a plain button unless told otherwise', () => {
		const target = document.createElement('div');
		const component = mount(Button, {
			target,
			props: {
				children: text('Click me')
			}
		});

		expect(target.querySelector('button')?.getAttribute('type')).toBe('button');
		expect(target.querySelector('button')?.textContent).toBe('Click me');

		unmount(component);
	});

	it('renders as disabled', () => {
		const target = document.createElement('div');
		const component = mount(Button, {
			target,
			props: {
				disabled: true,
				children: text('Disabled')
			}
		});

		const button = target.querySelector('button');
		expect(button?.disabled).toBe(true);

		unmount(component);
	});

	it('handles click events', () => {
		const target = document.createElement('div');
		const handleClick = vi.fn();
		const component = mount(Button, {
			target,
			props: {
				onclick: handleClick,
				children: text('Click')
			}
		});

		const button = target.querySelector('button');
		button?.click();
		expect(handleClick).toHaveBeenCalledTimes(1);

		unmount(component);
	});

	it('reports a toggle state only when given one', () => {
		const target = document.createElement('div');
		const on = mount(Button, { target, props: { pressed: true, children: text('For') } });
		const off = mount(Button, { target, props: { pressed: false, children: text('Against') } });
		const plain = mount(Button, { target, props: { children: text('Submit') } });

		expect(
			[...target.querySelectorAll('button')].map((b) => b.getAttribute('aria-pressed'))
		).toEqual(['true', 'false', null]);

		unmount(on);
		unmount(off);
		unmount(plain);
	});
});
