import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import ValueUpdate from '#lib/components/display/ValueUpdate.svelte';
import UpdateBox from '#lib/components/display/UpdateBox.svelte';

const text = (html: string) => createRawSnippet(() => ({ render: () => `<span>${html}</span>` }));

let component: ReturnType<typeof mount> | null = null;
afterEach(() => {
	if (component) unmount(component);
	component = null;
});

describe('ValueUpdate', () => {
	it('shows the label, then before → after, with the before dimmed apart', () => {
		const target = document.createElement('div');
		component = mount(ValueUpdate, {
			target,
			props: { label: 'Debt', before: text('10,000.00'), after: text('11,000.00') }
		});
		expect(target.querySelector('.label')?.textContent).toBe('Debt');
		expect(target.querySelector('.before')?.textContent).toBe('10,000.00');
		expect(target.querySelector('.after')?.textContent).toBe('11,000.00');
		// The arrow is decoration; a screen reader hears "to"
		expect(target.querySelector('.arrow')?.getAttribute('aria-hidden')).toBe('true');
		expect(target.querySelector('.visually-hidden')?.textContent).toBe('to');
	});

	// At 390px a long row wrapped after the arrow, leaving it at the end of
	// the first line and the value it points to alone on the next
	it('keeps the arrow with the value it points to', () => {
		const target = document.createElement('div');
		component = mount(ValueUpdate, {
			target,
			props: { label: 'Debt', before: text('10,000.00'), after: text('11,000.00') }
		});
		const arrow = target.querySelector('.arrow')!;
		expect(arrow.parentElement).toBe(target.querySelector('.after')!.parentElement);
		expect(arrow.parentElement).not.toBe(target.querySelector('.before')!.parentElement);
	});

	it('shows only the value without a before', () => {
		const target = document.createElement('div');
		component = mount(ValueUpdate, {
			target,
			props: { label: 'Upfront Fee', title: 'Charged once', after: text('5.00 BOLD') }
		});
		expect(target.querySelector('.before')).toBeNull();
		expect(target.querySelector('.arrow')).toBeNull();
		expect(target.querySelector('.after')?.textContent).toBe('5.00 BOLD');
		expect(target.querySelector<HTMLElement>('.label')?.title).toBe('Charged once');
	});
});

describe('UpdateBox', () => {
	it('titles its rows', () => {
		const target = document.createElement('div');
		component = mount(UpdateBox, {
			target,
			props: { title: 'Updated Loan Position', children: text('row') }
		});
		expect(target.querySelector('h3')?.textContent).toBe('Updated Loan Position');
		expect(target.querySelector('.rows')?.textContent).toBe('row');
	});
});
