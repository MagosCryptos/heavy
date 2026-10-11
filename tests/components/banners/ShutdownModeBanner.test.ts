import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import ShutdownModeBanner from '#lib/components/banners/ShutdownModeBanner.svelte';
import { shutdown } from '#lib/stores/index.js';

function shutdownStatus(branchId: 0 | 1 | 2, symbol: 'ETH' | 'WSTETH' | 'RETH') {
	return { branchId, symbol, shutdownTime: 1750000000, isShutdown: true };
}

describe('ShutdownModeBanner', () => {
	beforeEach(() => {
		shutdown.branchStatuses = [];
	});

	afterEach(() => {
		shutdown.branchStatuses = [];
	});

	it('is hidden by default', () => {
		const target = document.createElement('div');
		const component = mount(ShutdownModeBanner, { target });

		expect(target.querySelector('.info-banner')).toBeNull();

		unmount(component);
	});

	it('shows when a branch is shut down, with the shutdown copy and link', () => {
		shutdown.branchStatuses = [shutdownStatus(0, 'ETH')];

		const target = document.createElement('div');
		const component = mount(ShutdownModeBanner, { target });

		const banner = target.querySelector('.info-banner');
		expect(banner).toBeTruthy();
		expect(banner?.textContent).toContain('ETH branch is in Shutdown Mode');
		expect(banner?.textContent).toContain('close positions or redeem BOLD');
		expect(target.querySelector('a.link')?.getAttribute('href')).toContain(
			'#what-is-shutdown-mode'
		);
		// The one-line label narrow screens show instead of the message
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe('Shutdown Mode active');

		unmount(component);
	});

	it('pluralizes for multiple shutdown branches', () => {
		shutdown.branchStatuses = [shutdownStatus(0, 'ETH'), shutdownStatus(2, 'RETH')];

		const target = document.createElement('div');
		const component = mount(ShutdownModeBanner, { target });

		const banner = target.querySelector('.info-banner');
		expect(banner?.textContent).toContain('ETH, RETH branches are in Shutdown Mode');

		unmount(component);
	});
});
