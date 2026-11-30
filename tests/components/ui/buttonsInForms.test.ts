import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync, createRawSnippet } from 'svelte';
import CollateralSelector from '#lib/components/forms/CollateralSelector.svelte';
import Modal from '#lib/components/ui/Modal.svelte';
import Tabs from '#lib/components/ui/Tabs.svelte';
import { holdLiquityStats } from '../../mocks/heldStores.js';

// A <button> with no type is a submit button. The borrow, multiply, Update
// Loan and rate forms contain these three components, so a click on the
// collateral picker, a tab or a modal's close button submitted the form and
// started a flow for the position as typed so far.

let form: HTMLFormElement | null = null;
let component: ReturnType<typeof mount> | null = null;
let submitted = vi.fn();

// jsdom only runs a form's submit steps when the form is in the document
function mountInForm(mountInto: (target: HTMLElement) => ReturnType<typeof mount>) {
	form = document.createElement('form');
	submitted = vi.fn((e: Event) => e.preventDefault());
	form.addEventListener('submit', submitted);
	document.body.appendChild(form);
	// The collateral picker shows the stats' rates: held, they are not read
	holdLiquityStats();
	component = mountInto(form);
	flushSync();
	return form;
}

afterEach(() => {
	if (component) unmount(component);
	component = null;
	form?.remove();
	form = null;
});

describe('buttons inside a form', () => {
	// Without this, "did not submit" below could pass for the wrong reason
	// (a form jsdom never submits)
	it('control: an untyped button does submit the form', () => {
		const f = mountInForm(() => ({}) as ReturnType<typeof mount>);
		component = null;
		const probe = document.createElement('button');
		f.appendChild(probe);

		probe.click();

		expect(submitted).toHaveBeenCalledTimes(1);
	});

	it('the collateral picker opens and picks without submitting', () => {
		const onchange = vi.fn();
		const f = mountInForm((target) =>
			mount(CollateralSelector, { target, props: { value: 'ETH', onchange } })
		);

		f.querySelector<HTMLButtonElement>('.trigger')!.click();
		flushSync();
		expect(f.querySelector('[role="listbox"]')).toBeTruthy();

		f.querySelectorAll<HTMLButtonElement>('.option')[1]!.click();
		flushSync();

		expect(onchange).toHaveBeenCalledTimes(1);
		expect(submitted).not.toHaveBeenCalled();
	});

	it('a tab changes the tab without submitting', () => {
		const onchange = vi.fn();
		const f = mountInForm((target) =>
			mount(Tabs, {
				target,
				props: {
					tabs: [
						{ id: 'add', label: 'Add' },
						{ id: 'remove', label: 'Remove' }
					],
					active: 'remove',
					onchange
				}
			})
		);

		f.querySelectorAll<HTMLButtonElement>('.tab')[0]!.click();

		expect(onchange).toHaveBeenCalledWith('add');
		expect(submitted).not.toHaveBeenCalled();
	});

	it("a modal's close button closes it without submitting", () => {
		const onclose = vi.fn();
		const children = createRawSnippet(() => ({ render: () => '<span>content</span>' }));
		// The delegate modal renders inside the rate field, which is in a form
		const f = mountInForm((target) =>
			mount(Modal, { target, props: { open: true, title: 'Pick', onclose, children } })
		);

		f.querySelector<HTMLButtonElement>('.close-button')!.click();

		expect(onclose).toHaveBeenCalledTimes(1);
		expect(submitted).not.toHaveBeenCalled();
	});

	// The first submit button in a form is what Enter in a field presses
	it('Enter in an amount field does not press the picker or a tab', () => {
		const f = mountInForm((target) =>
			mount(CollateralSelector, { target, props: { value: 'ETH' } })
		);
		expect(f.querySelectorAll('button[type="submit"]').length).toBe(0);
		expect(f.querySelector<HTMLButtonElement>('.trigger')!.type).toBe('button');
	});
});
