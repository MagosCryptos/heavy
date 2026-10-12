import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import SafetyModeBanner from '#lib/components/banners/SafetyModeBanner.svelte';
import { safetyMode, shutdown } from '#lib/stores/index.js';

function safetyStatus(branchId: 0 | 1 | 2, symbol: 'ETH' | 'WSTETH' | 'RETH') {
	const totals = { totalColl: 14n, totalDebt: 10n, price: 10n ** 18n, ccr: 15n * 10n ** 17n };
	return { branchId, symbol, tcr: 1.4, ccr: 1.5, isBelowCcr: true, totals };
}

describe('SafetyModeBanner', () => {
	beforeEach(() => {
		safetyMode.branchStatuses = [];
		shutdown.branchStatuses = [];
	});

	afterEach(() => {
		safetyMode.branchStatuses = [];
		shutdown.branchStatuses = [];
	});

	it('is hidden by default', () => {
		const target = document.createElement('div');
		const component = mount(SafetyModeBanner, { target });

		expect(target.querySelector('.info-banner')).toBeNull();

		unmount(component);
	});

	it('shows when a branch is below CCR', () => {
		safetyMode.branchStatuses = [safetyStatus(0, 'ETH')];

		const target = document.createElement('div');
		const component = mount(SafetyModeBanner, { target });

		const banner = target.querySelector('.info-banner');
		expect(banner).toBeTruthy();
		expect(banner?.textContent).toContain('ETH branch is in Safety Mode');
		// The one-line label narrow screens show instead of the message
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe('Safety Mode active');

		unmount(component);
	});

	it('pluralizes for multiple branches', () => {
		safetyMode.branchStatuses = [safetyStatus(0, 'ETH'), safetyStatus(1, 'WSTETH')];

		const target = document.createElement('div');
		const component = mount(SafetyModeBanner, { target });

		const banner = target.querySelector('.info-banner');
		expect(banner?.textContent).toContain('ETH, WSTETH branches are in Safety Mode');

		unmount(component);
	});

	it('suppresses branches that are shut down (priority rule)', () => {
		safetyMode.branchStatuses = [safetyStatus(0, 'ETH')];
		shutdown.branchStatuses = [
			{ branchId: 0, symbol: 'ETH', shutdownTime: 1750000000, isShutdown: true }
		];

		const target = document.createElement('div');
		const component = mount(SafetyModeBanner, { target });

		// The only safety-mode branch is shut down: the shutdown banner owns it
		expect(target.querySelector('.info-banner')).toBeNull();

		unmount(component);
	});

	it('keeps showing non-shutdown branches when another branch is shut down', () => {
		safetyMode.branchStatuses = [safetyStatus(0, 'ETH'), safetyStatus(1, 'WSTETH')];
		shutdown.branchStatuses = [
			{ branchId: 0, symbol: 'ETH', shutdownTime: 1750000000, isShutdown: true }
		];

		const target = document.createElement('div');
		const component = mount(SafetyModeBanner, { target });

		const banner = target.querySelector('.info-banner');
		expect(banner?.textContent).toContain('WSTETH branch is in Safety Mode');
		expect(banner?.textContent).not.toContain('ETH,');

		unmount(component);
	});
});
