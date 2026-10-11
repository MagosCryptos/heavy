import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, createRawSnippet } from 'svelte';
import InfoBanner from '#lib/components/ui/InfoBanner.svelte';

/**
 * A banner can give a short label for narrow screens, as upstream's does. A
 * CSS rule under 640px hides the message and the long label and shows it.
 */

const message = createRawSnippet(() => ({ render: () => '<span>The long message.</span>' }));

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
	if (component) unmount(component);
	component = null;
});

function render(props: Record<string, unknown>) {
	const target = document.createElement('div');
	component = mount(InfoBanner, {
		target,
		props: {
			show: true,
			message,
			linkLabel: 'Learn more',
			linkHref: 'https://docs.test/',
			...props
		}
	});
	return target;
}

describe('InfoBanner', () => {
	it('renders the short label beside the long one, for the narrow-screen rule to swap', () => {
		const target = render({ linkLabelMobile: 'Something is off' });

		expect(target.querySelector('.info-banner')?.classList.contains('compact')).toBe(true);
		expect(target.querySelector('a.link .link-label')?.textContent).toBe('Learn more');
		expect(target.querySelector('a.link .link-label-mobile')?.textContent).toBe('Something is off');
	});

	it('keeps the plain link when no short label is given', () => {
		const target = render({});

		expect(target.querySelector('.info-banner')?.classList.contains('compact')).toBe(false);
		expect(target.querySelector('.link-label-mobile')).toBeNull();
		expect(target.querySelector('a.link')?.textContent?.trim()).toBe('Learn more');
	});
});
