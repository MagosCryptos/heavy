import { describe, it, expect } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import Alert from '#lib/components/ui/Alert.svelte';

// Typed children snippet: component tests must pass a real Snippet
const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Alert', () => {
	it('renders with title', () => {
		const target = document.createElement('div');
		const component = mount(Alert, {
			target,
			props: {
				title: 'Important',
				children: text('Message')
			}
		});

		const title = target.querySelector('.alert-title');
		expect(title?.textContent).toBe('Important');

		unmount(component);
	});

	it('does not render title when not provided', () => {
		const target = document.createElement('div');
		const component = mount(Alert, {
			target,
			props: {
				children: text('Message only')
			}
		});

		const title = target.querySelector('.alert-title');
		expect(title).toBeFalsy();

		unmount(component);
	});

	it('renders its content', () => {
		const target = document.createElement('div');
		const component = mount(Alert, {
			target,
			props: {
				children: text('Content')
			}
		});

		expect(target.querySelector('.alert-content')?.textContent).toBe('Content');

		unmount(component);
	});

	it('interrupts for an error and is polite otherwise', () => {
		const target = document.createElement('div');
		const error = mount(Alert, { target, props: { variant: 'error', children: text('Failed') } });
		const warning = mount(Alert, {
			target,
			props: { variant: 'warning', children: text('Careful') }
		});
		const info = mount(Alert, { target, props: { children: text('Note') } });

		expect([...target.querySelectorAll('.alert')].map((el) => el.getAttribute('role'))).toEqual([
			'alert',
			'status',
			'status'
		]);

		unmount(error);
		unmount(warning);
		unmount(info);
	});
});
