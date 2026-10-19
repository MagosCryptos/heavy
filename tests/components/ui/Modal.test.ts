import { describe, it, expect, vi } from 'vitest';
import { mount, unmount, flushSync, createRawSnippet } from 'svelte';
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

	// Selecting the text of a field and letting go over the backdrop closed the
	// modal and lost what was typed in it (an RPC URL, say)
	it('stays open when a press starts in the dialog and ends on the backdrop', () => {
		const target = document.createElement('div');
		const handleClose = vi.fn();
		const component = mount(Modal, {
			target,
			props: { open: true, title: 'Test Modal', onclose: handleClose, children: text('Content') }
		});
		const backdrop = target.querySelector('.modal-backdrop') as HTMLDivElement;
		const dialog = target.querySelector('.modal') as HTMLDivElement;

		// The browser delivers this click to the backdrop, which holds both ends
		dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
		backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
		backdrop.click();
		expect(handleClose).not.toHaveBeenCalled();

		// The next click that starts on the backdrop still closes it
		backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
		backdrop.click();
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

function press(key: string, init: KeyboardEventInit = {}) {
	const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
	window.dispatchEvent(event);
	return event;
}

describe('Modal dismissal', () => {
	// The transaction modal passes dismissible={false} while a transaction is
	// mid-flight: closing it then would lose the hash and let the user
	// submit the same flow again
	it('ignores Escape and a click on the backdrop, and has no close button, when it is not dismissible', () => {
		const target = document.createElement('div');
		const onclose = vi.fn();
		const component = mount(Modal, {
			target,
			props: { open: true, dismissible: false, title: 'Sending', onclose, children: text('...') }
		});
		flushSync();

		press('Escape');
		target.querySelector<HTMLElement>('.modal-backdrop')!.click();
		flushSync();

		expect(onclose).not.toHaveBeenCalled();
		expect(target.querySelector('.modal-backdrop')).toBeTruthy();
		expect(target.querySelector('.close-button')).toBeNull();

		unmount(component);
	});

	it('closes on Escape when it is dismissible', () => {
		const target = document.createElement('div');
		const onclose = vi.fn();
		const component = mount(Modal, {
			target,
			props: { open: true, title: 'Dialog', onclose, children: text('...') }
		});
		flushSync();

		press('Escape');

		expect(onclose).toHaveBeenCalledTimes(1);

		unmount(component);
	});

	it('does not react to Escape while it is closed', () => {
		const target = document.createElement('div');
		const onclose = vi.fn();
		const component = mount(Modal, {
			target,
			props: { open: false, title: 'Dialog', onclose, children: text('...') }
		});
		flushSync();

		press('Escape');

		expect(onclose).not.toHaveBeenCalled();

		unmount(component);
	});
});

describe('Modal focus', () => {
	function open() {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const children = createRawSnippet(() => ({
			render: () =>
				'<span><button id="first-in">One</button><button id="last-in">Two</button></span>'
		}));
		const component = mount(Modal, { target, props: { open: true, title: 'Dialog', children } });
		flushSync();
		const buttons = [...target.querySelectorAll<HTMLElement>('.modal button')];
		return {
			// The close button comes first in the dialog
			first: buttons[0],
			last: buttons[buttons.length - 1],
			close() {
				unmount(component);
				target.remove();
			}
		};
	}

	it('moves into the dialog when it opens', () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const component = mount(Modal, {
			target,
			props: { open: true, title: 'Dialog', children: text('...') }
		});
		flushSync();

		expect(document.activeElement).toBe(target.querySelector('.modal'));

		unmount(component);
		target.remove();
	});

	it('wraps Tab from the last control to the first, and Shift+Tab the other way', () => {
		const { first, last, close } = open();
		expect(last!.id).toBe('last-in');
		expect(first!.classList.contains('close-button')).toBe(true);

		last!.focus();
		const forward = press('Tab');
		expect(forward.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(first);

		const backward = press('Tab', { shiftKey: true });
		expect(backward.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(last);

		close();
	});

	it('keeps focus on the dialog when nothing in it can take focus', () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const component = mount(Modal, {
			target,
			props: { open: true, title: 'Dialog', dismissible: false, children: text('Nothing to press') }
		});
		flushSync();
		const dialog = target.querySelector<HTMLElement>('.modal')!;
		expect(dialog.querySelector('button')).toBeNull();

		const forward = press('Tab');

		expect(forward.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(dialog);

		unmount(component);
		target.remove();
	});

	it('leaves Tab alone between the ends', () => {
		const { first, close } = open();
		first!.focus();

		const forward = press('Tab');

		expect(forward.defaultPrevented).toBe(false);

		close();
	});

	it('brings focus back inside when it was on the dialog itself and the user presses Shift+Tab', () => {
		const { last, close } = open();
		// Focus starts on the dialog container, which is not one of the controls
		const dialog = document.querySelector<HTMLElement>('.modal')!;
		dialog.focus();

		const backward = press('Tab', { shiftKey: true });

		expect(backward.defaultPrevented).toBe(true);
		expect(document.activeElement).toBe(last);

		close();
	});
});
