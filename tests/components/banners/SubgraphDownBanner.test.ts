import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import SubgraphDownBanner from '#lib/components/banners/SubgraphDownBanner.svelte';
import { subgraphHealth } from '#lib/stores/index.js';

describe('SubgraphDownBanner', () => {
	beforeEach(() => {
		subgraphHealth.clearError();
	});

	afterEach(() => {
		subgraphHealth.clearError();
	});

	it('is hidden by default', () => {
		const target = document.createElement('div');
		const component = mount(SubgraphDownBanner, { target });

		expect(target.querySelector('.info-banner')).toBeNull();

		unmount(component);
	});

	it('shows when the subgraph reports an error', () => {
		subgraphHealth.setError('fetch failed');

		const target = document.createElement('div');
		const component = mount(SubgraphDownBanner, { target });

		const banner = target.querySelector('.info-banner');
		expect(banner).toBeTruthy();
		expect(banner?.textContent).toContain('The Graph');
		expect(target.querySelector('a.link')?.getAttribute('href')).toContain(
			'#what-happens-when-the-graph-is-down'
		);
		// Upstream's wording, word for word
		expect(target.querySelector('.message')?.textContent?.trim()).toBe(
			'Some data is currently unavailable (The Graph), functionality might be limited.'
		);
		// The one-line label narrow screens show instead of the message
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe(
			'Some data temporarily unavailable'
		);

		unmount(component);
	});

	it('hides again after the error clears', () => {
		subgraphHealth.setError('fetch failed');

		const target = document.createElement('div');
		let component = mount(SubgraphDownBanner, { target });
		expect(target.querySelector('.info-banner')).toBeTruthy();
		unmount(component);

		subgraphHealth.clearError();

		const target2 = document.createElement('div');
		component = mount(SubgraphDownBanner, { target: target2 });
		expect(target2.querySelector('.info-banner')).toBeNull();
		unmount(component);
	});
});
