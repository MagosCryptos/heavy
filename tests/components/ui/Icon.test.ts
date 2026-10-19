import { describe, it, expect } from 'vitest';
import { mount, unmount } from 'svelte';
import Icon from '#lib/components/ui/Icon.svelte';
import type { IconName } from '#lib/components/ui/index.js';

function render(name: IconName, size?: number) {
	const target = document.createElement('div');
	const component = mount(Icon, { target, props: { name, ...(size !== undefined && { size }) } });
	return { svg: target.querySelector('svg')!, destroy: () => unmount(component) };
}

// What each icon draws: the shapes it is made of, in order
const SHAPES: Record<IconName, string[]> = {
	warning: ['path', 'path', 'path'],
	info: ['circle', 'path', 'path'],
	'shield-check': ['path', 'path'],
	close: ['line', 'line'],
	'chevron-down': ['polyline'],
	dashboard: ['rect', 'rect', 'rect', 'rect'],
	borrow: ['circle', 'line', 'line'],
	multiply: ['polygon', 'polyline', 'polyline'],
	earn: ['polyline', 'polyline'],
	stake: ['rect', 'path'],
	redeem: ['polyline', 'path', 'polyline', 'path'],
	account: ['circle', 'path']
};

describe('Icon', () => {
	it.each(Object.entries(SHAPES))('draws %s', (name, shapes) => {
		const { svg, destroy } = render(name as IconName);

		expect([...svg.children].map((el) => el.tagName.toLowerCase())).toEqual(shapes);
		destroy();
	});

	it('draws a different picture for every name', () => {
		const pictures = (Object.keys(SHAPES) as IconName[]).map((name) => {
			const { svg, destroy } = render(name);
			const picture = svg.innerHTML;
			destroy();
			return picture;
		});

		expect(new Set(pictures).size).toBe(pictures.length);
	});

	it('draws the warning as a triangle and the info as a circle', () => {
		const warning = render('warning');
		const info = render('info');

		expect(warning.svg.querySelector('path')!.getAttribute('d')).toMatch(/^m21\.73 18/);
		expect(info.svg.querySelector('circle')!.getAttribute('r')).toBe('10');
		warning.destroy();
		info.destroy();
	});

	it('is 16 px unless told otherwise', () => {
		const small = render('warning');
		const large = render('close', 24);

		expect(small.svg.getAttribute('width')).toBe('16');
		expect(small.svg.getAttribute('height')).toBe('16');
		expect(large.svg.getAttribute('width')).toBe('24');
		expect(large.svg.getAttribute('height')).toBe('24');
		small.destroy();
		large.destroy();
	});

	// The words beside an icon say the same; a screen reader should not stop on it
	it('is hidden from assistive technology', () => {
		const { svg, destroy } = render('warning');

		expect(svg.getAttribute('aria-hidden')).toBe('true');
		destroy();
	});

	it('takes the colour of the text around it', () => {
		const { svg, destroy } = render('warning');

		expect(svg.getAttribute('stroke')).toBe('currentColor');
		expect(svg.getAttribute('fill')).toBe('none');
		destroy();
	});

	it('draws the status icons with round ends, and the navigation icons with square ones', () => {
		for (const name of ['warning', 'info', 'shield-check'] as const) {
			const { svg, destroy } = render(name);
			expect(svg.getAttribute('stroke-linecap')).toBe('round');
			expect(svg.getAttribute('stroke-linejoin')).toBe('round');
			destroy();
		}
		for (const name of ['close', 'chevron-down', 'dashboard', 'account'] as const) {
			const { svg, destroy } = render(name);
			expect(svg.hasAttribute('stroke-linecap')).toBe(false);
			expect(svg.hasAttribute('stroke-linejoin')).toBe(false);
			destroy();
		}
	});

	it('draws the chevron on a 20 px grid and the rest on a 24 px one', () => {
		const chevron = render('chevron-down', 20);
		const close = render('close');

		expect(chevron.svg.getAttribute('viewBox')).toBe('0 0 20 20');
		expect(close.svg.getAttribute('viewBox')).toBe('0 0 24 24');
		chevron.destroy();
		close.destroy();
	});
});
