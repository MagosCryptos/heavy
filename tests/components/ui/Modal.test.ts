import { describe, it, expect, vi } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import Modal from '#lib/components/ui/Modal.svelte';
import { createReactiveState } from '../../mocks/reactiveState.svelte.js';

// Typed children snippet: component tests must pass a real Snippet
const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Modal', () => {
	it('renders when open is true', () => {
		const target = document.createElement('div');
		const component = mount(Modal, {
			target,
			props: {
				open: true,
				title: 'Test Modal',
				children: text('Modal content')
			}
		});

		const modal = target.querySelector('.modal-backdrop');
		expect(modal).toBeTruthy();

		const title = target.querySelector('.modal-title');
		expect(title?.textContent).toBe('Test Modal');

		unmount(component);
	});

	it('does not render when open is false', () => {
		const target = document.createElement('div');
		const component = mount(Modal, {
			target,
			props: {
				open: false,
				title: 'Hidden Modal',
				children: text('Modal content')
			}
		});

		const modal = target.querySelector('.modal-backdrop');
		expect(modal).toBeFalsy();

		unmount(component);
	});

	it('renders close button', () => {
		const target = document.createElement('div');
		const component = mount(Modal, {
			target,
			props: {
				open: true,
				title: 'Closable Modal',
				children: text('Modal content')
			}
		});

		const closeButton = target.querySelector('.close-button');
		expect(closeButton).toBeTruthy();

		unmount(component);
	});

	it('calls onclose when close button is clicked', () => {
		const target = document.createElement('div');
		const handleClose = vi.fn();
		const component = mount(Modal, {
			target,
			props: {
				open: true,
				title: 'Test Modal',
				onclose: handleClose,
				children: text('Modal content')
			}
		});

		const closeButton = target.querySelector('.close-button') as HTMLButtonElement;
		closeButton?.click();
		expect(handleClose).toHaveBeenCalledTimes(1);

		unmount(component);
	});

	it('calls onclose when backdrop is clicked', () => {
		const target = document.createElement('div');
		const handleClose = vi.fn();
		const component = mount(Modal, {
			target,
			props: {
				open: true,
				title: 'Test Modal',
				onclose: handleClose,
				children: text('Modal content')
			}
		});

		const backdrop = target.querySelector('.modal-backdrop') as HTMLDivElement;
		backdrop?.click();
		expect(handleClose).toHaveBeenCalledTimes(1);

		unmount(component);
	});

	it('does not close when modal content is clicked', () => {
		const target = document.createElement('div');
		const handleClose = vi.fn();
		const component = mount(Modal, {
			target,
			props: {
				open: true,
				title: 'Test Modal',
				onclose: handleClose,
				children: text('Modal content')
			}
		});

		const modal = target.querySelector('.modal') as HTMLDivElement;
		modal?.click();
		expect(handleClose).not.toHaveBeenCalled();

		unmount(component);
	});

	// aria-modal alone left the page behind clickable, focusable and readable
	describe('the page behind it', () => {
		function layout() {
			// <body> > header, already-inert aside, w3m-modal, main > [section, slot]
			const header = document.createElement('header');
			header.innerHTML = '<button>Behind</button>';
			const aside = document.createElement('aside');
			aside.setAttribute('inert', '');
			const appKit = document.createElement('w3m-modal');
			const main = document.createElement('main');
			const section = document.createElement('section');
			const slot = document.createElement('div');
			main.append(section, slot);
			document.body.append(header, aside, appKit, main);
			return { header, aside, appKit, main, section, slot };
		}

		it('is inert while the modal is open, and only then', async () => {
			const { header, aside, appKit, main, section, slot } = layout();
			const { flushSync } = await import('svelte');
			const state = createReactiveState({ open: true });
			const component = mount(Modal, {
				target: slot,
				props: {
					get open() {
						return state.open;
					},
					title: 'Dialog',
					children: text('Content')
				}
			});
			flushSync();

			expect(header.hasAttribute('inert')).toBe(true);
			expect(section.hasAttribute('inert')).toBe(true);
			expect(main.hasAttribute('inert')).toBe(false);
			expect(slot.querySelector('.modal')?.closest('[inert]')).toBeNull();
			// AppKit's wallet modal stays usable
			expect(appKit.hasAttribute('inert')).toBe(false);

			state.open = false;
			flushSync();

			expect(header.hasAttribute('inert')).toBe(false);
			expect(section.hasAttribute('inert')).toBe(false);
			// What was inert before stays inert
			expect(aside.hasAttribute('inert')).toBe(true);

			unmount(component);
			for (const el of [header, aside, appKit, main]) el.remove();
		});

		it('is released when the modal is unmounted while open', async () => {
			const { header, aside, appKit, main, slot } = layout();
			const { flushSync } = await import('svelte');
			const component = mount(Modal, {
				target: slot,
				props: { open: true, title: 'Dialog', children: text('Content') }
			});
			flushSync();
			expect(header.hasAttribute('inert')).toBe(true);

			unmount(component);

			expect(header.hasAttribute('inert')).toBe(false);
			for (const el of [header, aside, appKit, main]) el.remove();
		});
	});
});
