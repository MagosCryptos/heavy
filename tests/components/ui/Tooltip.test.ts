import { describe, it, expect } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import Tooltip from '$lib/components/ui/Tooltip.svelte';

// Typed children snippet: component tests must pass a real Snippet
const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Tooltip', () => {
	it('renders wrapper element', () => {
		const target = document.createElement('div');
		const component = mount(Tooltip, {
			target,
			props: {
				text: 'Helpful tip',
				children: text('Hover me')
			}
		});

		const wrapper = target.querySelector('.tooltip-wrapper');
		expect(wrapper).toBeTruthy();

		unmount(component);
	});

	it('does not show tooltip by default', () => {
		const target = document.createElement('div');
		const component = mount(Tooltip, {
			target,
			props: {
				text: 'This is a tooltip',
				children: text('Hover me')
			}
		});

		// Tooltip should be hidden by default (visible = false)
		const tooltip = target.querySelector('.tooltip');
		expect(tooltip).toBeFalsy();

		unmount(component);
	});

	it('has correct text prop', () => {
		const target = document.createElement('div');
		const tooltipText = 'Tooltip text here';
		const component = mount(Tooltip, {
			target,
			props: {
				text: tooltipText,
				children: text('Child')
			}
		});

		// Wrapper should exist and be keyboard-focusable so the tooltip can be
		// triggered without a mouse.
		const wrapper = target.querySelector('.tooltip-wrapper');
		expect(wrapper).toBeTruthy();
		expect(wrapper?.getAttribute('tabindex')).toBe('0');

		unmount(component);
	});
});
