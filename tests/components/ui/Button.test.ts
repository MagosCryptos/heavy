import { describe, it, expect, vi } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import Button from '#lib/components/ui/Button.svelte';

// Typed children snippet: component tests must pass a real Snippet
const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Button', () => {
	it('renders with default props', () => {
		const target = document.createElement('div');
		const component = mount(Button, {
			target,
			props: {
				children: text('Click me')
			}
		});

		const button = target.querySelector('button');
		expect(button).toBeTruthy();
		expect(button?.classList.contains('button')).toBe(true);
		expect(button?.classList.contains('primary')).toBe(true);
		expect(button?.classList.contains('md')).toBe(true);

		unmount(component);
	});

	it('renders with secondary variant', () => {
		const target = document.createElement('div');
		const component = mount(Button, {
			target,
			props: {
				variant: 'secondary',
				children: text('Secondary')
			}
		});

		const button = target.querySelector('button');
		expect(button?.classList.contains('secondary')).toBe(true);

		unmount(component);
	});

	it('renders with different sizes', () => {
		const target = document.createElement('div');

		// Test small size
		let component = mount(Button, {
			target,
			props: {
				size: 'sm',
				children: text('Small')
			}
		});
		expect(target.querySelector('button')?.classList.contains('sm')).toBe(true);
		unmount(component);

		// Test large size
		target.innerHTML = '';
		component = mount(Button, {
			target,
			props: {
				size: 'lg',
				children: text('Large')
			}
		});
		expect(target.querySelector('button')?.classList.contains('lg')).toBe(true);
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

	it('renders all variant types', () => {
		const variants = ['primary', 'secondary', 'tertiary', 'positive', 'negative'] as const;
		const target = document.createElement('div');

		for (const variant of variants) {
			target.innerHTML = '';
			const component = mount(Button, {
				target,
				props: {
					variant,
					children: text(variant)
				}
			});
			expect(target.querySelector('button')?.classList.contains(variant)).toBe(true);
			unmount(component);
		}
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
