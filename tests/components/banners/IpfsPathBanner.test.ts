import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import IpfsPathBanner from '#lib/components/banners/IpfsPathBanner.svelte';

function render(path: string) {
	history.replaceState(null, '', path);
	const target = document.createElement('div');
	const component = mount(IpfsPathBanner, { target });
	return { target, component };
}

describe('IpfsPathBanner', () => {
	afterEach(() => {
		history.replaceState(null, '', '/');
	});

	it('is hidden at the domain root', () => {
		const { target, component } = render('/earn/');
		expect(target.querySelector('.info-banner')).toBeNull();
		unmount(component);
	});

	it.each(['/ipfs/bafytest/', '/ipfs/bafytest/earn/', '/ipns/heavy.example/'])(
		'warns on a path gateway (%s)',
		(path) => {
			const { target, component } = render(path);
			const banner = target.querySelector('.info-banner');
			expect(banner?.textContent).toContain('shared IPFS gateway path');
			expect(banner?.textContent).toContain(window.location.host);
			expect(target.querySelector('a.link')?.getAttribute('href')).toContain('#path-gateway');
			unmount(component);
		}
	);

	it('does not warn on a path that only starts like one', () => {
		const { target, component } = render('/ipfsx/bafytest/');
		expect(target.querySelector('.info-banner')).toBeNull();
		unmount(component);
	});

	it('closes when dismissed', () => {
		const { target, component } = render('/ipfs/bafytest/');
		target.querySelector<HTMLButtonElement>('button.dismiss')?.click();
		flushSync();
		expect(target.querySelector('.info-banner')).toBeNull();
		unmount(component);
	});
});
